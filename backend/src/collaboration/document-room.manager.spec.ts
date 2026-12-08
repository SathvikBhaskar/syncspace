import { BadRequestException } from '@nestjs/common';
import * as Y from 'yjs';
import type { DocumentPersistenceService } from './document-persistence.service';
import {
  DocumentRoomManager,
  MalformedYjsUpdateError,
  MAX_UPDATE_BYTES,
  StaleGenerationError,
} from './document-room.manager';

describe('DocumentRoomManager', () => {
  let manager: DocumentRoomManager;
  let persistenceMock: {
    loadDocumentState: jest.Mock;
    appendUpdate: jest.Mock;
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
});
