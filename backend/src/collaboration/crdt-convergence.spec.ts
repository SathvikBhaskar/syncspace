import * as Y from 'yjs';
import { extractPlainTextFromYDoc } from './document-persistence.service';

describe('Yjs CRDT Correctness & Convergence', () => {
  it('converges deterministically under concurrent text insertions across 3 independent Y.Docs', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const docC = new Y.Doc();

    // Initialize shared baseline once, then sync to B and C.
    docA.getText('content').insert(0, 'Hello');
    const initUpdate = Y.encodeStateAsUpdate(docA);
    Y.applyUpdate(docB, initUpdate);
    Y.applyUpdate(docC, initUpdate);

    // Concurrent independent edits before any sync:
    docA.getText('content').insert(5, ' World');
    docB.getText('content').insert(5, ' Team');
    docC.getText('content').insert(0, '[Sync] ');

    const uA = Y.encodeStateAsUpdate(docA);
    const uB = Y.encodeStateAsUpdate(docB);
    const uC = Y.encodeStateAsUpdate(docC);

    // Apply in different orders to each doc.
    Y.applyUpdate(docA, uB);
    Y.applyUpdate(docA, uC);

    Y.applyUpdate(docB, uC);
    Y.applyUpdate(docB, uA);

    Y.applyUpdate(docC, uA);
    Y.applyUpdate(docC, uB);

    const textA = docA.getText('content').toJSON();
    const textB = docB.getText('content').toJSON();
    const textC = docC.getText('content').toJSON();

    expect(textA).toBe(textB);
    expect(textB).toBe(textC);
    expect(textA).toContain('[Sync] ');
    expect(textA).toContain('Hello');
    expect(textA).toContain('World');
    expect(textA).toContain('Team');

    // Canonical binary state vectors must also match identically.
    expect(Buffer.from(Y.encodeStateVector(docA))).toEqual(
      Buffer.from(Y.encodeStateVector(docB)),
    );
    expect(Buffer.from(Y.encodeStateVector(docB))).toEqual(
      Buffer.from(Y.encodeStateVector(docC)),
    );
  });

  it('converges under concurrent deletion and XML formatting edits (Tiptap fragment)', () => {
    const doc1 = new Y.Doc();
    const doc2 = new Y.Doc();

    const frag1 = doc1.getXmlFragment('default');
    const para = new Y.XmlElement('paragraph');
    const xmlText = new Y.XmlText('Collaborative editing test');
    para.insert(0, [xmlText]);
    frag1.insert(0, [para]);

    Y.applyUpdate(doc2, Y.encodeStateAsUpdate(doc1));

    // Concurrent formatting + deletion on shared paragraph XML text.
    const t1 = (doc1.getXmlFragment('default').get(0) as Y.XmlElement).get(0) as Y.XmlText;
    const t2 = (doc2.getXmlFragment('default').get(0) as Y.XmlElement).get(0) as Y.XmlText;

    t1.format(0, 13, { bold: true });
    t2.delete(14, 7); // deletes "editing"
    t2.insert(14, 'sync');

    const u1 = Y.encodeStateAsUpdate(doc1, Y.encodeStateVector(doc2));
    const u2 = Y.encodeStateAsUpdate(doc2, Y.encodeStateVector(doc1));

    Y.applyUpdate(doc1, u2);
    Y.applyUpdate(doc2, u1);

    expect(extractPlainTextFromYDoc(doc1)).toBe('Collaborative sync test');
    expect(extractPlainTextFromYDoc(doc2)).toBe('Collaborative sync test');
    expect(t1.toDelta()).toEqual(t2.toDelta());
  });

  it('remains idempotent under duplicate and out-of-order updates and detects empty diffs', () => {
    const source = new Y.Doc();
    const target = new Y.Doc();
    const updates: Uint8Array[] = [];

    source.on('update', (u: Uint8Array) => updates.push(u));
    source.getText('content').insert(0, 'First ');
    source.getText('content').insert(6, 'Second ');
    source.getText('content').insert(13, 'Third');

    // Deliver out of order (3rd, 1st, 2nd) AND duplicate 2nd update.
    Y.applyUpdate(target, updates[2]);
    Y.applyUpdate(target, updates[0]);
    Y.applyUpdate(target, updates[1]);
    Y.applyUpdate(target, updates[1]);

    expect(target.getText('content').toJSON()).toBe('First Second Third');

    // Duplicate diff check against target state vector produces empty 2-byte update.
    const diff = Y.diffUpdate(updates[1], Y.encodeStateVector(target));
    expect(diff.byteLength).toBeLessThanOrEqual(2);
  });

  it('synchronizes reconnecting client cleanly via state vectors without duplicating content', () => {
    const server = new Y.Doc();
    const client = new Y.Doc();

    server.getText('content').insert(0, 'Base ');
    Y.applyUpdate(client, Y.encodeStateAsUpdate(server));

    // Client disconnects and edits locally while server receives peer edits.
    client.getText('content').insert(5, '[Offline] ');
    server.getText('content').insert(5, '[Online]');

    // Reconnect handshake: exchange missing updates using state vectors.
    const serverSv = Y.encodeStateVector(server);
    const clientSv = Y.encodeStateVector(client);

    const missingOnServer = Y.encodeStateAsUpdate(client, serverSv);
    const missingOnClient = Y.encodeStateAsUpdate(server, clientSv);

    Y.applyUpdate(server, missingOnServer);
    Y.applyUpdate(client, missingOnClient);

    expect(server.getText('content').toJSON()).toBe(client.getText('content').toJSON());
    expect(server.getText('content').toJSON()).toContain('[Offline]');
    expect(server.getText('content').toJSON()).toContain('[Online]');
  });
});
