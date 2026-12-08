import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import * as Y from 'yjs';
import {
  COMPACTION_UPDATE_THRESHOLD,
  DocumentPersistenceService,
  extractPlainTextFromYDoc,
} from './document-persistence.service';

export const MAX_UPDATE_BYTES = 256 * 1024;
export const MAX_ROOM_PERSIST_QUEUE_DEPTH = 200;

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
  compacting: boolean;
  idleTimer: NodeJS.Timeout | null;
}

@Injectable()
export class DocumentRoomManager implements OnModuleDestroy {
  private readonly logger = new Logger(DocumentRoomManager.name);
  private readonly rooms = new Map<string, ActiveDocumentRoom>();
  private readonly initPromises = new Map<string, Promise<ActiveDocumentRoom>>();

  constructor(private readonly persistence: DocumentPersistenceService) {}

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
    if (room.idleTimer) {
      clearTimeout(room.idleTimer);
      room.idleTimer = null;
    }
    try {
      await room.persistQueue;
    } catch {
      // Ignore pending errors during teardown.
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
  ): Promise<{
    duplicate: boolean;
    updateId: string | null;
    generation: number;
    appliedUpdate: Uint8Array;
  }> {
    if (updateBytes.byteLength === 0 || updateBytes.byteLength > MAX_UPDATE_BYTES) {
      throw new BadRequestException(
        `Update payload must be between 1 and ${MAX_UPDATE_BYTES} bytes`,
      );
    }

    // Validate Yjs binary structure before acquiring queue or touching DB.
    try {
      Y.decodeUpdate(updateBytes);
    } catch {
      throw new MalformedYjsUpdateError('Invalid Yjs binary update payload');
    }

    const room = await this.getOrLoadRoom(documentId);

    if (room.pendingPersistCount >= MAX_ROOM_PERSIST_QUEUE_DEPTH) {
      throw new RoomBackpressureError('Document persistence queue is temporarily full');
    }

    room.pendingPersistCount += 1;

    const runTask = async () => {
      if (expectedGeneration !== undefined && expectedGeneration !== room.generation) {
        throw new StaleGenerationError(room.generation);
      }

      if (room.isArchived) {
        throw new BadRequestException('Cannot edit an archived document');
      }

      // Compute diff against current room state to detect duplicate/empty updates cleanly.
      const beforeSv = Y.encodeStateVector(room.doc);
      const unseenDiff = Y.diffUpdate(updateBytes, beforeSv);
      if (unseenDiff.byteLength <= 2) {
        return {
          duplicate: true,
          updateId: null,
          generation: room.generation,
          appliedUpdate: unseenDiff,
        };
      }

      // Apply to an isolated clone first to extract accurate plainText and verify
      // Y.applyUpdate succeeds before committing to PostgreSQL.
      const previewDoc = new Y.Doc();
      Y.applyUpdate(previewDoc, Y.encodeStateAsUpdate(room.doc));
      Y.applyUpdate(previewDoc, updateBytes);
      const nextPlainText = extractPlainTextFromYDoc(previewDoc);
      previewDoc.destroy();

      // Durable write MUST succeed before mutating room.doc or broadcasting.
      const persisted = await this.persistence.appendUpdate(
        documentId,
        authorId,
        updateBytes,
        nextPlainText,
      );

      Y.applyUpdate(room.doc, updateBytes, 'remote-client');
      room.uncompactedCount += 1;

      if (room.uncompactedCount >= COMPACTION_UPDATE_THRESHOLD && !room.compacting) {
        room.compacting = true;
        void this.persistence
          .compactUpdates(documentId)
          .then((res) => {
            room.uncompactedCount = Math.max(0, room.uncompactedCount - res.compactedRows);
          })
          .catch((err) => {
            this.logger.warn(
              `Background compaction failed for ${documentId}: ${err instanceof Error ? err.message : String(err)}`,
            );
          })
          .finally(() => {
            room.compacting = false;
          });
      }

      return {
        duplicate: false,
        updateId: persisted.updateId,
        generation: room.generation,
        appliedUpdate: updateBytes,
      };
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

  async createVersionFromActiveOrDb(
    documentId: string,
    userId: string,
    label?: string,
  ) {
    const room = this.rooms.get(documentId);
    if (!room) {
      return this.persistence.createVersion(documentId, userId, label);
    }

    await room.persistQueue;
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
            compacting: false,
            idleTimer: null,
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
