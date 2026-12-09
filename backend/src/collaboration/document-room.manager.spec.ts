import { BadRequestException } from '@nestjs/common';
import * as Y from 'yjs';
import type { DocumentPersistenceService } from './document-persistence.service';
import {
  BatchAuthorizationError,
  DocumentRoomManager,
  MalformedYjsUpdateError,
  MAX_ROOM_PERSIST_QUEUE_DEPTH,
  MAX_UPDATE_BYTES,
  RoomBackpressureError,
  StaleGenerationError,
} from './document-room.manager';

describe('DocumentRoomManager', () => {
  let manager: DocumentRoomManager;
  let persistenceMock: {
    loadDocumentState: jest.Mock;
    appendUpdate: jest.Mock;
    appendUpdatesBatch: jest.Mock;
    compactUpdates: jest.Mock;
    createVersion: jest.Mock;
    restoreVersion: jest.Mock;
  };

  beforeEach(() => {
    persistenceMock = {
      loadDocumentState: jest.fn().mockImplementation(async () => ({
        doc: new Y.Doc(),
        generation: 1,
        workspaceId: 'ws-1',
        isArchived: false,
        uncompactedCount: 0,
      })),
      appendUpdate: jest.fn().mockResolvedValue({ updateId: '1' }),
      appendUpdatesBatch: jest.fn().mockImplementation(async (_docId, entries: unknown[]) => ({
        updateIds: entries.map((_, idx) => String(idx + 1)),
      })),
      compactUpdates: jest.fn().mockResolvedValue({ compactedRows: 0, snapshotBytes: 0 }),
      createVersion: jest.fn(),
      restoreVersion: jest.fn(),
    };

    manager = new DocumentRoomManager(
      persistenceMock as unknown as DocumentPersistenceService,
    );
  });

  afterEach(async () => {
    await manager.onModuleDestroy();
  });

  it('uses single-flight loading when two sockets join the same document concurrently', async () => {
    const [roomA, roomB] = await Promise.all([
      manager.joinRoom('doc-1', 'sock-1'),
      manager.joinRoom('doc-1', 'sock-2'),
    ]);

    expect(persistenceMock.loadDocumentState).toHaveBeenCalledTimes(1);
    expect(roomA).toBe(roomB);
    expect(roomA.sockets.size).toBe(2);
  });

  it('rejects oversized and malformed binary updates cleanly', async () => {
    await expect(
      manager.applyAndPersistUpdate('doc-1', 'u1', new Uint8Array(MAX_UPDATE_BYTES + 1)),
    ).rejects.toThrow(BadRequestException);

    await expect(
      manager.applyAndPersistUpdate('doc-1', 'u1', new Uint8Array([255, 255, 255])),
    ).rejects.toThrow(MalformedYjsUpdateError);
  });

  it('rejects stale generation updates and leaves room state intact if persistence fails', async () => {
    await manager.joinRoom('doc-1', 'sock-1');

    const local = new Y.Doc();
    local.getText('content').insert(0, 'Hello');
    const update = Y.encodeStateAsUpdate(local);

    await expect(
      manager.applyAndPersistUpdate('doc-1', 'u1', update, 0),
    ).rejects.toThrow(StaleGenerationError);

    persistenceMock.appendUpdate.mockRejectedValueOnce(new Error('DB connection lost'));
    await expect(
      manager.applyAndPersistUpdate('doc-1', 'u1', update, 1),
    ).rejects.toThrow('DB connection lost');

    const room = manager.getRoom('doc-1')!;
    expect(room.doc.getText('content').toJSON()).toBe('');
  });

  it('detects duplicate updates idempotently without writing duplicate DB rows', async () => {
    await manager.joinRoom('doc-1', 'sock-1');
    const local = new Y.Doc();
    local.getText('content').insert(0, 'Once');
    const update = Y.encodeStateAsUpdate(local);

    const first = await manager.applyAndPersistUpdate('doc-1', 'u1', update, 1);
    const second = await manager.applyAndPersistUpdate('doc-1', 'u1', update, 1);

    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(persistenceMock.appendUpdate).toHaveBeenCalledTimes(1);
  });

  it('serializes version restoration inside persistQueue so subsequent stale-generation updates reject cleanly', async () => {
    await manager.joinRoom('doc-1', 'sock-1');

    const v1Doc = new Y.Doc();
    v1Doc.getText('content').insert(0, 'Restored V1');
    const v1Snapshot = Y.encodeStateAsUpdate(v1Doc);

    let releaseRestore!: () => void;
    persistenceMock.restoreVersion.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseRestore = () =>
            resolve({
              generation: 2,
              restoredFromVersionNumber: 1,
              yjsSnapshot: v1Snapshot,
            });
        }),
    );

    const restorePromise = manager.restoreVersion('doc-1', 'ver-1', 'u1');

    const staleClient = new Y.Doc();
    staleClient.getText('content').insert(0, 'Late gen-1 edit');
    const staleUpdate = Y.encodeStateAsUpdate(staleClient);

    const concurrentUpdatePromise = manager.applyAndPersistUpdate(
      'doc-1',
      'u2',
      staleUpdate,
      1,
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(persistenceMock.appendUpdate).not.toHaveBeenCalled();

    releaseRestore();
    const restored = await restorePromise;
    expect(restored.generation).toBe(2);

    await expect(concurrentUpdatePromise).rejects.toThrow(StaleGenerationError);
    expect(persistenceMock.appendUpdate).not.toHaveBeenCalled();
    expect(manager.getRoom('doc-1')?.doc.getText('content').toJSON()).toBe('Restored V1');
  });

  it('groups concurrent updates into a single durable batch and preserves per-item ack IDs', async () => {
    manager.configureBatching({ mode: 'batched', batchWindowMs: 15, maxBatchSize: 16 });
    await manager.joinRoom('doc-1', 'sock-1');

    const d1 = new Y.Doc();
    d1.getText('content').insert(0, 'A');
    const u1 = Y.encodeStateAsUpdate(d1);

    const d2 = new Y.Doc();
    d2.getText('content').insert(0, 'B');
    const u2 = Y.encodeStateAsUpdate(d2);

    const [r1, r2] = await Promise.all([
      manager.applyAndPersistUpdate('doc-1', 'u1', u1, 1),
      manager.applyAndPersistUpdate('doc-1', 'u2', u2, 1),
    ]);

    expect(persistenceMock.appendUpdatesBatch).toHaveBeenCalledTimes(1);
    expect(persistenceMock.appendUpdate).not.toHaveBeenCalled();
    expect(r1.updateId).toBe('1');
    expect(r2.updateId).toBe('2');
    const finalContent = manager.getRoom('doc-1')!.doc.getText('content').toJSON();
    expect(finalContent).toContain('A');
    expect(finalContent).toContain('B');
  });

  it('leaves room.doc untouched when group commit persistence throws', async () => {
    manager.configureBatching({ mode: 'batched', batchWindowMs: 10, maxBatchSize: 16 });
    await manager.joinRoom('doc-1', 'sock-1');

    const d1 = new Y.Doc();
    d1.getText('content').insert(0, 'FailA');
    const d2 = new Y.Doc();
    d2.getText('content').insert(0, 'FailB');

    persistenceMock.appendUpdatesBatch.mockRejectedValueOnce(new Error('Batch commit failed'));

    const p1 = manager.applyAndPersistUpdate('doc-1', 'u1', Y.encodeStateAsUpdate(d1), 1);
    const p2 = manager.applyAndPersistUpdate('doc-1', 'u2', Y.encodeStateAsUpdate(d2), 1);

    await expect(p1).rejects.toThrow('Batch commit failed');
    await expect(p2).rejects.toThrow('Batch commit failed');
    expect(manager.getRoom('doc-1')!.doc.getText('content').toJSON()).toBe('');
  });

  it('isolates rejected session/generation items inside a batch without failing valid siblings', async () => {
    manager.configureBatching({ mode: 'batched', batchWindowMs: 15, maxBatchSize: 16 });
    await manager.joinRoom('doc-1', 'sock-1');

    const d1 = new Y.Doc();
    d1.getText('content').insert(0, 'Allowed');
    const d2 = new Y.Doc();
    d2.getText('content').insert(0, 'Revoked');

    const [res1, res2] = await Promise.allSettled([
      manager.applyAndPersistUpdate('doc-1', 'u1', Y.encodeStateAsUpdate(d1), 1, {
        checkSessionAlive: () => true,
      }),
      manager.applyAndPersistUpdate('doc-1', 'u2', Y.encodeStateAsUpdate(d2), 1, {
        checkSessionAlive: () => false,
      }),
    ]);

    expect(res1.status).toBe('fulfilled');
    expect(res2.status).toBe('rejected');
    if (res2.status === 'rejected') {
      expect(res2.reason).toBeInstanceOf(BatchAuthorizationError);
    }
    expect(manager.getRoom('doc-1')!.doc.getText('content').toJSON()).toBe('Allowed');
  });

  it('enforces queue depth backpressure and flushes queued batch items on shutdown', async () => {
    manager.configureBatching({ mode: 'batched', batchWindowMs: 50, maxBatchSize: 256 });
    await manager.joinRoom('doc-1', 'sock-1');

    const pending: Array<Promise<unknown>> = [];
    for (let i = 0; i < MAX_ROOM_PERSIST_QUEUE_DEPTH; i++) {
      const d = new Y.Doc();
      d.getText('content').insert(0, `${i}`);
      pending.push(manager.applyAndPersistUpdate('doc-1', 'u1', Y.encodeStateAsUpdate(d), 1));
    }

    const overflowDoc = new Y.Doc();
    overflowDoc.getText('content').insert(0, 'overflow');
    await expect(
      manager.applyAndPersistUpdate('doc-1', 'u1', Y.encodeStateAsUpdate(overflowDoc), 1),
    ).rejects.toThrow(RoomBackpressureError);

    await manager.onModuleDestroy();
    const settled = await Promise.allSettled(pending);
    expect(settled.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(persistenceMock.appendUpdatesBatch).toHaveBeenCalled();
  });
});
