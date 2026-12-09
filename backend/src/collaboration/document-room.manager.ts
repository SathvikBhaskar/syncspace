import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import * as Y from 'yjs';
import { hasPermissions, WorkspacePermission } from '../workspaces/permissions';
import { CollaborationAuthService } from './collaboration-auth.service';
import { CollaborationProfiler } from './collaboration-profiler';
import {
  COMPACTION_UPDATE_THRESHOLD,
  DocumentPersistenceService,
  extractPlainTextFromYDoc,
} from './document-persistence.service';

export const MAX_UPDATE_BYTES = 256 * 1024;
export const MAX_ROOM_PERSIST_QUEUE_DEPTH = 200;

export type CollabPersistMode = 'batched' | 'sequential';

export interface BatchConfig {
  mode: CollabPersistMode;
  batchWindowMs: number;
  maxBatchSize: number;
}

export class RoomBackpressureError extends Error {
  readonly code = 'QUEUE_FULL';
}

export class StaleGenerationError extends Error {
  readonly code = 'STALE_GENERATION';
  constructor(public readonly currentGeneration: number) {
    super(`Document generation mismatch; current generation is ${currentGeneration}`);
  }
}

export class MalformedYjsUpdateError extends Error {
  readonly code = 'MALFORMED_UPDATE';
}

export class BatchAuthorizationError extends Error {
  constructor(
    public readonly code: 'FORBIDDEN' | 'AUTH_EXPIRED' | 'ACCESS_REVOKED',
    message: string,
  ) {
    super(message);
  }
}

export interface PersistUpdateResult {
  duplicate: boolean;
  updateId: string | null;
  generation: number;
  appliedUpdate: Uint8Array;
}

export interface UpdateCommitOptions {
  checkSessionAlive?: () => boolean;
}

interface PendingBatchItem {
  authorId: string;
  updateBytes: Uint8Array;
  expectedGeneration?: number;
  enqueuedAtGeneration: number;
  enqueuedAtMs: number;
  checkSessionAlive?: () => boolean;
  resolve: (result: PersistUpdateResult) => void;
  reject: (error: unknown) => void;
}

export interface ActiveDocumentRoom {
  documentId: string;
  workspaceId: string;
  doc: Y.Doc;
  generation: number;
  isArchived: boolean;
  uncompactedCount: number;
  sockets: Set<string>;
  pendingPersistCount: number;
  persistQueue: Promise<void>;
  pendingBatch: PendingBatchItem[];
  batchTimer: NodeJS.Timeout | null;
  compacting: boolean;
  compactionPromise: Promise<void> | null;
  compactionTimer: NodeJS.Timeout | null;
  idleTimer: NodeJS.Timeout | null;
  evicting: boolean;
}

function parsePersistMode(raw: string | undefined): CollabPersistMode {
  return raw?.trim().toLowerCase() === 'sequential' ? 'sequential' : 'batched';
}

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

@Injectable()
export class DocumentRoomManager implements OnModuleDestroy {
  private readonly logger = new Logger(DocumentRoomManager.name);
  private readonly rooms = new Map<string, ActiveDocumentRoom>();
  private readonly initPromises = new Map<string, Promise<ActiveDocumentRoom>>();
  private batchConfig: BatchConfig;

  constructor(
    private readonly persistence: DocumentPersistenceService,
    @Optional() private readonly profiler?: CollaborationProfiler,
    @Optional() private readonly authService?: CollaborationAuthService,
  ) {
    this.batchConfig = {
      mode: parsePersistMode(process.env.COLLAB_PERSIST_MODE),
      batchWindowMs: parseBoundedInt(process.env.COLLAB_BATCH_WINDOW_MS, 2, 0, 100),
      maxBatchSize: parseBoundedInt(process.env.COLLAB_BATCH_MAX_SIZE, 64, 1, 128),
    };
  }

  getBatchConfig(): BatchConfig {
    return { ...this.batchConfig };
  }

  configureBatching(next: Partial<BatchConfig>): void {
    this.batchConfig = {
      ...this.batchConfig,
      ...next,
    };
  }

  setRoomArchived(documentId: string, isArchived: boolean): void {
    const room = this.rooms.get(documentId);
    if (room) {
      room.isArchived = isArchived;
    }
  }

  async joinRoom(documentId: string, socketId: string): Promise<ActiveDocumentRoom> {
    const room = await this.getOrLoadRoom(documentId);
    if (room.idleTimer) {
      clearTimeout(room.idleTimer);
      room.idleTimer = null;
    }
    room.sockets.add(socketId);
    return room;
  }

  leaveRoom(documentId: string, socketId: string): void {
    const room = this.rooms.get(documentId);
    if (!room) return;
    room.sockets.delete(socketId);

    if (room.sockets.size === 0 && !room.idleTimer) {
      room.idleTimer = setTimeout(() => {
        const latest = this.rooms.get(documentId);
        if (latest && latest.sockets.size === 0) {
          void this.evictRoom(documentId);
        }
      }, 15_000);
      room.idleTimer.unref?.();
    }
  }

  getRoom(documentId: string): ActiveDocumentRoom | undefined {
    return this.rooms.get(documentId);
  }

  async evictRoom(documentId: string): Promise<void> {
    const room = this.rooms.get(documentId);
    if (!room) return;
    room.evicting = true;
    if (room.idleTimer) {
      clearTimeout(room.idleTimer);
      room.idleTimer = null;
    }
    if (room.compactionTimer) {
      clearTimeout(room.compactionTimer);
      room.compactionTimer = null;
    }
    this.drainPendingBatchToQueue(room);
    try {
      await room.persistQueue;
    } catch {
      // Ignore pending errors during teardown.
    }
    if (room.compactionPromise) {
      try {
        await room.compactionPromise;
      } catch {
        // Ignore compaction errors during teardown.
      }
    }
    room.doc.destroy();
    this.rooms.delete(documentId);
  }

  encodeStateVector(room: ActiveDocumentRoom): Uint8Array {
    return Y.encodeStateVector(room.doc);
  }

  encodeSyncDiff(room: ActiveDocumentRoom, clientStateVector?: Uint8Array): Uint8Array {
    if (clientStateVector && clientStateVector.byteLength > 0) {
      try {
        return Y.encodeStateAsUpdate(room.doc, clientStateVector);
      } catch {
        // Fallback to full state if client sent an invalid state vector.
      }
    }
    return Y.encodeStateAsUpdate(room.doc);
  }

  async applyAndPersistUpdate(
    documentId: string,
    authorId: string,
    updateBytes: Uint8Array,
    expectedGeneration?: number,
    options?: UpdateCommitOptions,
  ): Promise<PersistUpdateResult> {
    const prof = this.profiler?.enabled;
    const validateStart = prof ? performance.now() : 0;

    if (updateBytes.byteLength === 0 || updateBytes.byteLength > MAX_UPDATE_BYTES) {
      this.profiler?.recordUpdate({ rejected: true });
      throw new BadRequestException(
        `Update payload must be between 1 and ${MAX_UPDATE_BYTES} bytes`,
      );
    }

    // Validate Yjs binary structure before acquiring queue or touching DB.
    try {
      Y.decodeUpdate(updateBytes);
    } catch {
      this.profiler?.recordUpdate({ rejected: true });
      throw new MalformedYjsUpdateError('Invalid Yjs binary update payload');
    }

    if (prof) {
      this.profiler?.recordStage('validateMs', performance.now() - validateStart);
    }

    const room = await this.getOrLoadRoom(documentId);

    if (room.pendingPersistCount >= MAX_ROOM_PERSIST_QUEUE_DEPTH) {
      this.profiler?.recordUpdate({ rejected: true, queueDepth: room.pendingPersistCount });
      throw new RoomBackpressureError('Document persistence queue is temporarily full');
    }

    if (this.batchConfig.mode === 'sequential' || this.batchConfig.maxBatchSize <= 1) {
      return this.enqueueSequential(room, authorId, updateBytes, expectedGeneration, options);
    }

    return this.enqueueBatched(room, authorId, updateBytes, expectedGeneration, options);
  }

  private async enqueueSequential(
    room: ActiveDocumentRoom,
    authorId: string,
    updateBytes: Uint8Array,
    expectedGeneration?: number,
    options?: UpdateCommitOptions,
  ): Promise<PersistUpdateResult> {
    const prof = this.profiler?.enabled;
    room.pendingPersistCount += 1;
    const enqueuedAtMs = prof ? performance.now() : 0;
    this.profiler?.recordUpdate({ queueDepth: room.pendingPersistCount });

    const runTask = async (): Promise<PersistUpdateResult> => {
      if (prof) {
        this.profiler?.recordStage('queueWaitMs', performance.now() - enqueuedAtMs);
      }

      const item: PendingBatchItem = {
        authorId,
        updateBytes,
        expectedGeneration,
        enqueuedAtGeneration: room.generation,
        enqueuedAtMs,
        checkSessionAlive: options?.checkSessionAlive,
        resolve: () => undefined,
        reject: () => undefined,
      };

      return new Promise<PersistUpdateResult>((resolve, reject) => {
        item.resolve = resolve;
        item.reject = reject;
        void this.processBatch(room, [item]);
      });
    };

    const taskPromise = room.persistQueue.then(runTask, runTask);
    room.persistQueue = taskPromise.then(
      () => undefined,
      () => undefined,
    );

    try {
      return await taskPromise;
    } finally {
      room.pendingPersistCount = Math.max(0, room.pendingPersistCount - 1);
    }
  }

  private enqueueBatched(
    room: ActiveDocumentRoom,
    authorId: string,
    updateBytes: Uint8Array,
    expectedGeneration?: number,
    options?: UpdateCommitOptions,
  ): Promise<PersistUpdateResult> {
    const prof = this.profiler?.enabled;
    room.pendingPersistCount += 1;
    const enqueuedAtMs = prof ? performance.now() : 0;
    this.profiler?.recordUpdate({ queueDepth: room.pendingPersistCount });

    return new Promise<PersistUpdateResult>((resolve, reject) => {
      const wrappedResolve = (res: PersistUpdateResult) => {
        room.pendingPersistCount = Math.max(0, room.pendingPersistCount - 1);
        resolve(res);
      };
      const wrappedReject = (err: unknown) => {
        room.pendingPersistCount = Math.max(0, room.pendingPersistCount - 1);
        reject(err);
      };

      room.pendingBatch.push({
        authorId,
        updateBytes,
        expectedGeneration,
        enqueuedAtGeneration: room.generation,
        enqueuedAtMs,
        checkSessionAlive: options?.checkSessionAlive,
        resolve: wrappedResolve,
        reject: wrappedReject,
      });

      if (
        room.pendingBatch.length >= this.batchConfig.maxBatchSize ||
        this.batchConfig.batchWindowMs === 0
      ) {
        if (room.batchTimer) {
          clearTimeout(room.batchTimer);
          room.batchTimer = null;
        }
        this.drainPendingBatchToQueue(room);
      } else if (!room.batchTimer) {
        room.batchTimer = setTimeout(() => {
          room.batchTimer = null;
          this.drainPendingBatchToQueue(room);
        }, this.batchConfig.batchWindowMs);
        room.batchTimer.unref?.();
      }
    });
  }

  private drainPendingBatchToQueue(room: ActiveDocumentRoom): void {
    if (room.batchTimer) {
      clearTimeout(room.batchTimer);
      room.batchTimer = null;
    }

    while (room.pendingBatch.length > 0) {
      const batch = room.pendingBatch.splice(0, this.batchConfig.maxBatchSize);
      const flushPromise = room.persistQueue.then(
        () => this.processBatch(room, batch),
        () => this.processBatch(room, batch),
      );
      room.persistQueue = flushPromise.then(
        () => undefined,
        () => undefined,
      );
    }
  }

  private async processBatch(
    room: ActiveDocumentRoom,
    batchItems: PendingBatchItem[],
  ): Promise<void> {
    if (batchItems.length === 0) return;
    const prof = this.profiler?.enabled;
    const queueFlushStart = prof ? performance.now() : 0;

    if (prof && this.batchConfig.mode !== 'sequential') {
      for (const item of batchItems) {
        this.profiler?.recordStage('queueWaitMs', queueFlushStart - item.enqueuedAtMs);
      }
    }

    // 1. Live session checks (in-memory expiry/revocation/room state).
    const sessionValidItems: PendingBatchItem[] = [];
    for (const item of batchItems) {
      if (item.checkSessionAlive && !item.checkSessionAlive()) {
        this.profiler?.recordUpdate({ rejected: true });
        item.reject(new BatchAuthorizationError('AUTH_EXPIRED', 'Session expired or revoked'));
      } else {
        sessionValidItems.push(item);
      }
    }
    if (sessionValidItems.length === 0) return;

    // 2. Linearization-point live PostgreSQL authorization & document state check.
    let authValidItems = sessionValidItems;
    if (this.authService) {
      const authStart = prof ? performance.now() : 0;
      const distinctAuthorIds = Array.from(new Set(sessionValidItems.map((i) => i.authorId)));
      const authState = await this.authService.getBatchCommitAuthState(
        room.workspaceId,
        room.documentId,
        distinctAuthorIds,
      );
      if (prof) {
        this.profiler?.recordStage('authLookupMs', performance.now() - authStart);
      }

      if (!authState.documentExists) {
        for (const item of sessionValidItems) {
          this.profiler?.recordUpdate({ rejected: true });
          item.reject(
            new BatchAuthorizationError('ACCESS_REVOKED', 'Document was deleted'),
          );
        }
        return;
      }

      if (authState.isArchived) {
        room.isArchived = true;
      }

      const surviving: PendingBatchItem[] = [];
      for (const item of sessionValidItems) {
        const liveRole = authState.rolesByUserId.get(item.authorId);
        if (!liveRole) {
          this.profiler?.recordUpdate({ rejected: true });
          item.reject(
            new BatchAuthorizationError('ACCESS_REVOKED', 'Workspace membership removed'),
          );
          continue;
        }
        if (!hasPermissions(liveRole, [WorkspacePermission.CONTENT_WRITE])) {
          this.profiler?.recordUpdate({ rejected: true });
          item.reject(
            new BatchAuthorizationError('FORBIDDEN', 'Read-only members cannot modify documents'),
          );
          continue;
        }
        surviving.push(item);
      }
      authValidItems = surviving;
    }

    if (authValidItems.length === 0) return;

    // 3. Generation & archive guards evaluated after queue/restore serialization.
    const validItems: PendingBatchItem[] = [];
    for (const item of authValidItems) {
      const effectiveExpected = item.expectedGeneration ?? item.enqueuedAtGeneration;
      if (effectiveExpected !== room.generation) {
        this.profiler?.recordUpdate({ rejected: true });
        item.reject(new StaleGenerationError(room.generation));
        continue;
      }
      if (room.isArchived) {
        this.profiler?.recordUpdate({ rejected: true });
        item.reject(new BadRequestException('Cannot edit an archived document'));
        continue;
      }
      validItems.push(item);
    }
    if (validItems.length === 0) return;

    // 4. Stage candidate updates on an isolated clone first so room.doc is never
    // mutated until the durable PostgreSQL commit succeeds.
    const applyStart = prof ? performance.now() : 0;
    const previewDoc = new Y.Doc();
    Y.applyUpdate(previewDoc, Y.encodeStateAsUpdate(room.doc));

    const duplicateItems: Array<{ item: PendingBatchItem; unseenDiff: Uint8Array }> = [];
    const nonDuplicateItems: PendingBatchItem[] = [];

    for (const item of validItems) {
      try {
        const currentSv = Y.encodeStateVector(previewDoc);
        const unseenDiff = Y.diffUpdate(item.updateBytes, currentSv);
        if (unseenDiff.byteLength <= 2) {
          duplicateItems.push({ item, unseenDiff });
          this.profiler?.recordUpdate({ duplicate: true });
        } else {
          Y.applyUpdate(previewDoc, item.updateBytes);
          nonDuplicateItems.push(item);
        }
      } catch (err) {
        this.profiler?.recordUpdate({ rejected: true });
        item.reject(err);
      }
    }

    if (prof) {
      this.profiler?.recordStage('yjsApplyMs', performance.now() - applyStart);
    }

    if (nonDuplicateItems.length === 0) {
      previewDoc.destroy();
      this.profiler?.recordBatch(duplicateItems.length, false);
      for (const dup of duplicateItems) {
        dup.item.resolve({
          duplicate: true,
          updateId: null,
          generation: room.generation,
          appliedUpdate: dup.unseenDiff,
        });
      }
      return;
    }

    const ptStart = prof ? performance.now() : 0;
    const nextPlainText = extractPlainTextFromYDoc(previewDoc);
    previewDoc.destroy();
    if (prof) {
      this.profiler?.recordStage('plainTextMs', performance.now() - ptStart);
    }

    // 5. Commit all surviving non-duplicate updates durably in ONE PostgreSQL transaction.
    let persistedIds: string[];
    try {
      if (nonDuplicateItems.length === 1 || !this.persistence.appendUpdatesBatch) {
        const single = nonDuplicateItems[0]!;
        const singleRes = await this.persistence.appendUpdate(
          room.documentId,
          single.authorId,
          single.updateBytes,
          nextPlainText,
        );
        persistedIds = [singleRes.updateId];
      } else {
        const batchRes = await this.persistence.appendUpdatesBatch(
          room.documentId,
          nonDuplicateItems.map((i) => ({
            authorId: i.authorId,
            updateBytes: i.updateBytes,
          })),
          nextPlainText,
        );
        persistedIds = batchRes.updateIds;
      }
    } catch (err) {
      // PostgreSQL commit failed; room.doc was never modified.
      this.profiler?.recordBatch(nonDuplicateItems.length, false);
      for (const dup of duplicateItems) {
        dup.item.resolve({
          duplicate: true,
          updateId: null,
          generation: room.generation,
          appliedUpdate: dup.unseenDiff,
        });
      }
      for (const item of nonDuplicateItems) {
        item.reject(err);
      }
      return;
    }

    // 6. Commit succeeded: apply committed updates to authoritative room.doc and resolve.
    const commitApplyStart = prof ? performance.now() : 0;
    for (const item of nonDuplicateItems) {
      Y.applyUpdate(room.doc, item.updateBytes, 'remote-client');
    }
    if (prof) {
      this.profiler?.recordStage('yjsApplyMs', performance.now() - commitApplyStart);
      this.profiler?.recordBatch(nonDuplicateItems.length, true);
    }

    room.uncompactedCount += nonDuplicateItems.length;
    this.maybeStartCompaction(room);

    for (const dup of duplicateItems) {
      dup.item.resolve({
        duplicate: true,
        updateId: null,
        generation: room.generation,
        appliedUpdate: dup.unseenDiff,
      });
    }
    nonDuplicateItems.forEach((item, idx) => {
      item.resolve({
        duplicate: false,
        updateId: persistedIds[idx] ?? null,
        generation: room.generation,
        appliedUpdate: item.updateBytes,
      });
    });
  }

  private maybeStartCompaction(room: ActiveDocumentRoom): void {
    if (room.uncompactedCount < COMPACTION_UPDATE_THRESHOLD || room.compacting || room.evicting) {
      return;
    }
    if (room.uncompactedCount >= COMPACTION_UPDATE_THRESHOLD * 4) {
      if (room.compactionTimer) {
        clearTimeout(room.compactionTimer);
        room.compactionTimer = null;
      }
      this.runCompactionNow(room);
      return;
    }

    if (room.compactionTimer) {
      clearTimeout(room.compactionTimer);
    }
    room.compactionTimer = setTimeout(() => {
      room.compactionTimer = null;
      if (!room.evicting && !room.compacting && room.uncompactedCount >= COMPACTION_UPDATE_THRESHOLD) {
        this.runCompactionNow(room);
      }
    }, 200);
    room.compactionTimer.unref?.();
  }

  private runCompactionNow(room: ActiveDocumentRoom): void {
    if (room.compacting || room.evicting) return;
    room.compacting = true;
    const p = this.persistence
      .compactUpdates(room.documentId)
      .then((res) => {
        room.uncompactedCount = Math.max(0, room.uncompactedCount - res.compactedRows);
      })
      .catch((err) => {
        this.logger.warn(
          `Background compaction failed for ${room.documentId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      })
      .finally(() => {
        room.compacting = false;
        if (room.compactionPromise === p) {
          room.compactionPromise = null;
        }
      });
    room.compactionPromise = p;
  }

  async createVersionFromActiveOrDb(
    documentId: string,
    userId: string,
    label?: string,
  ) {
    const room = this.rooms.get(documentId);
    if (!room) {
      return this.persistence.createVersion(documentId, userId, label);
    }

    this.drainPendingBatchToQueue(room);
    await room.persistQueue;
    if (room.compactionPromise) {
      await room.compactionPromise;
    }

    const snapshot = Y.encodeStateAsUpdate(room.doc);
    const plainText = extractPlainTextFromYDoc(room.doc);
    return this.persistence.createVersion(
      documentId,
      userId,
      label,
      snapshot,
      plainText,
    );
  }

  async restoreVersion(documentId: string, versionId: string, userId: string) {
    const activeRoom = this.rooms.get(documentId);

    const executeRestore = async () => {
      if (activeRoom?.compactionTimer) {
        clearTimeout(activeRoom.compactionTimer);
        activeRoom.compactionTimer = null;
      }
      if (activeRoom?.compactionPromise) {
        try {
          await activeRoom.compactionPromise;
        } catch {
          // Ignore failed background compaction prior to restore.
        }
      }

      const currentBytes = activeRoom ? Y.encodeStateAsUpdate(activeRoom.doc) : undefined;
      const currentText = activeRoom ? extractPlainTextFromYDoc(activeRoom.doc) : undefined;

      const restored = await this.persistence.restoreVersion(
        documentId,
        versionId,
        userId,
        currentBytes,
        currentText,
      );

      if (activeRoom) {
        const nextDoc = new Y.Doc();
        if (restored.yjsSnapshot.byteLength > 0) {
          Y.applyUpdate(nextDoc, restored.yjsSnapshot, 'version-restore');
        }
        activeRoom.doc.destroy();
        activeRoom.doc = nextDoc;
        activeRoom.generation = restored.generation;
        activeRoom.uncompactedCount = 0;
      }

      return restored;
    };

    if (!activeRoom) {
      return executeRestore();
    }

    const restorePromise = activeRoom.persistQueue.then(executeRestore, executeRestore);
    activeRoom.persistQueue = restorePromise.then(
      () => undefined,
      () => undefined,
    );
    return restorePromise;
  }

  async onModuleDestroy(): Promise<void> {
    const ids = Array.from(this.rooms.keys());
    await Promise.all(ids.map((id) => this.evictRoom(id)));
  }

  private async getOrLoadRoom(documentId: string): Promise<ActiveDocumentRoom> {
    const existing = this.rooms.get(documentId);
    if (existing) {
      return existing;
    }

    let initPromise = this.initPromises.get(documentId);
    if (!initPromise) {
      initPromise = this.persistence
        .loadDocumentState(documentId)
        .then((loaded) => {
          const room: ActiveDocumentRoom = {
            documentId,
            workspaceId: loaded.workspaceId,
            doc: loaded.doc,
            generation: loaded.generation,
            isArchived: loaded.isArchived,
            uncompactedCount: loaded.uncompactedCount,
            sockets: new Set<string>(),
            pendingPersistCount: 0,
            persistQueue: Promise.resolve(),
            pendingBatch: [],
            batchTimer: null,
            compacting: false,
            compactionPromise: null,
            compactionTimer: null,
            idleTimer: null,
            evicting: false,
          };
          this.rooms.set(documentId, room);
          return room;
        })
        .finally(() => {
          this.initPromises.delete(documentId);
        });

      this.initPromises.set(documentId, initPromise);
    }

    return initPromise;
  }
}
