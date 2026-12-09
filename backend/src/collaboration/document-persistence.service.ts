import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as Y from 'yjs';
import { PrismaService } from '../prisma/prisma.service';
import { CollaborationProfiler } from './collaboration-profiler';

export const COMPACTION_UPDATE_THRESHOLD = 50;

export interface LoadedDocumentState {
  doc: Y.Doc;
  generation: number;
  workspaceId: string;
  isArchived: boolean;
  uncompactedCount: number;
}

export interface PersistedUpdateResult {
  updateId: string;
  uncompactedCountHint?: number;
}

export interface DocumentVersionSummary {
  id: string;
  documentId: string;
  versionNumber: number;
  label: string | null;
  plainText: string;
  createdAt: Date;
  createdBy: {
    id: string;
    name: string;
    email: string;
    avatarColor: string;
  } | null;
}

@Injectable()
export class DocumentPersistenceService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly profiler?: CollaborationProfiler,
  ) {}

  async loadDocumentState(documentId: string): Promise<LoadedDocumentState> {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        workspaceId: true,
        yjsState: true,
        generation: true,
        isArchived: true,
      },
    });

    if (!document) {
      throw new NotFoundException('Document not found');
    }

    const updates = await this.prisma.documentUpdate.findMany({
      where: { documentId },
      orderBy: { id: 'asc' },
      select: { updateBlob: true },
    });

    const doc = new Y.Doc();
    if (document.yjsState && document.yjsState.byteLength > 0) {
      Y.applyUpdate(doc, new Uint8Array(document.yjsState), 'persistence-load');
    }
    for (const row of updates) {
      Y.applyUpdate(doc, new Uint8Array(row.updateBlob), 'persistence-load');
    }

    return {
      doc,
      generation: document.generation,
      workspaceId: document.workspaceId,
      isArchived: document.isArchived,
      uncompactedCount: updates.length,
    };
  }

  async appendUpdate(
    documentId: string,
    authorId: string,
    updateBytes: Uint8Array,
    plainText: string,
  ): Promise<PersistedUpdateResult> {
    const start = this.profiler?.enabled ? performance.now() : 0;
    const created = await this.prisma.$transaction(async (tx) => {
      const updateRow = await tx.documentUpdate.create({
        data: {
          documentId,
          authorId,
          updateBlob: Buffer.from(updateBytes),
        },
        select: { id: true },
      });

      await tx.document.update({
        where: { id: documentId },
        data: {
          updatedById: authorId,
          plainText,
        },
      });

      return updateRow;
    });

    if (this.profiler?.enabled) {
      this.profiler.recordStage('dbTxMs', performance.now() - start);
    }

    return {
      updateId: created.id.toString(),
    };
  }

  async appendUpdatesBatch(
    documentId: string,
    entries: Array<{ authorId: string; updateBytes: Uint8Array }>,
    plainText: string,
  ): Promise<{ updateIds: string[] }> {
    if (entries.length === 0) {
      return { updateIds: [] };
    }

    const start = this.profiler?.enabled ? performance.now() : 0;
    const createdIds = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.documentUpdate.createManyAndReturn({
        data: entries.map((entry) => ({
          documentId,
          authorId: entry.authorId,
          updateBlob: Buffer.from(entry.updateBytes),
        })),
        select: { id: true },
      });

      await tx.document.update({
        where: { id: documentId },
        data: {
          updatedById: entries[entries.length - 1]!.authorId,
          plainText,
        },
      });

      return rows.map((row) => row.id.toString());
    });

    if (this.profiler?.enabled) {
      this.profiler.recordStage('dbTxMs', performance.now() - start);
    }

    return { updateIds: createdIds };
  }

  async compactUpdates(documentId: string): Promise<{
    compactedRows: number;
    snapshotBytes: number;
  }> {
    const start = this.profiler?.enabled ? performance.now() : 0;
    const result = await this.prisma.$transaction(async (tx) => {
      // Lock document row so compaction cannot interleave with concurrent version restoration.
      await tx.$queryRaw`SELECT id FROM "documents" WHERE id = ${documentId}::uuid FOR UPDATE`;

      const docRow = await tx.document.findUnique({
        where: { id: documentId },
        select: { id: true, yjsState: true },
      });

      if (!docRow) {
        throw new NotFoundException('Document not found');
      }

      const updates = await tx.documentUpdate.findMany({
        where: { documentId },
        orderBy: { id: 'asc' },
        select: { id: true, updateBlob: true },
      });

      if (updates.length === 0) {
        return {
          compactedRows: 0,
          snapshotBytes: docRow.yjsState?.byteLength ?? 0,
        };
      }

      const maxId = updates[updates.length - 1].id;
      const parts: Uint8Array[] = [];
      if (docRow.yjsState && docRow.yjsState.byteLength > 0) {
        parts.push(new Uint8Array(docRow.yjsState));
      }
      for (const item of updates) {
        parts.push(new Uint8Array(item.updateBlob));
      }

      const merged = Y.mergeUpdates(parts);
      const tempDoc = new Y.Doc();
      Y.applyUpdate(tempDoc, merged);
      const plainText = extractPlainTextFromYDoc(tempDoc);
      tempDoc.destroy();

      await tx.document.update({
        where: { id: documentId },
        data: {
          yjsState: Buffer.from(merged),
          plainText,
        },
      });

      // Only delete updates up to maxId so any concurrent update inserted after
      // our snapshot read (id > maxId) is preserved intact.
      const deleted = await tx.documentUpdate.deleteMany({
        where: {
          documentId,
          id: { lte: maxId },
        },
      });

      return {
        compactedRows: deleted.count,
        snapshotBytes: merged.byteLength,
      };
    });

    if (this.profiler?.enabled) {
      this.profiler.recordStage('compactionMs', performance.now() - start);
      this.profiler.recordCompaction();
    }

    return result;
  }

  async createVersion(
    documentId: string,
    userId: string,
    label?: string,
    liveStateBytes?: Uint8Array,
    livePlainText?: string,
  ): Promise<DocumentVersionSummary> {
    let stateToSave = liveStateBytes;
    let textToSave = livePlainText;

    if (!stateToSave) {
      const loaded = await this.loadDocumentState(documentId);
      stateToSave = Y.encodeStateAsUpdate(loaded.doc);
      textToSave = extractPlainTextFromYDoc(loaded.doc);
      loaded.doc.destroy();
    }

    const finalState = stateToSave;
    const finalText = textToSave ?? '';

    return this.prisma.$transaction(async (tx) => {
      const doc = await tx.document.findUnique({
        where: { id: documentId },
        select: { id: true, workspaceId: true },
      });

      if (!doc) {
        throw new NotFoundException('Document not found');
      }

      const latest = await tx.documentVersion.findFirst({
        where: { documentId },
        orderBy: { versionNumber: 'desc' },
        select: { versionNumber: true },
      });

      const versionNumber = (latest?.versionNumber ?? 0) + 1;

      const created = await tx.documentVersion.create({
        data: {
          documentId,
          createdById: userId,
          versionNumber,
          label: label?.trim() || null,
          yjsSnapshot: Buffer.from(finalState),
          plainText: finalText,
        },
        select: {
          id: true,
          documentId: true,
          versionNumber: true,
          label: true,
          plainText: true,
          createdAt: true,
          createdBy: {
            select: {
              id: true,
              name: true,
              email: true,
              avatarColor: true,
            },
          },
        },
      });

      await tx.activityLog.create({
        data: {
          workspaceId: doc.workspaceId,
          actorId: userId,
          action: 'document.version_created',
          entityType: 'document_version',
          entityId: created.id,
          metadata: {
            documentId,
            versionNumber,
            label: created.label,
          },
        },
      });

      return created;
    });
  }

  async listVersions(documentId: string): Promise<DocumentVersionSummary[]> {
    return this.prisma.documentVersion.findMany({
      where: { documentId },
      orderBy: { versionNumber: 'desc' },
      select: {
        id: true,
        documentId: true,
        versionNumber: true,
        label: true,
        plainText: true,
        createdAt: true,
        createdBy: {
          select: {
            id: true,
            name: true,
            email: true,
            avatarColor: true,
          },
        },
      },
    });
  }

  async getVersion(documentId: string, versionId: string): Promise<DocumentVersionSummary> {
    const version = await this.prisma.documentVersion.findFirst({
      where: { id: versionId, documentId },
      select: {
        id: true,
        documentId: true,
        versionNumber: true,
        label: true,
        plainText: true,
        createdAt: true,
        createdBy: {
          select: {
            id: true,
            name: true,
            email: true,
            avatarColor: true,
          },
        },
      },
    });

    if (!version) {
      throw new NotFoundException('Document version not found');
    }

    return version;
  }

  async restoreVersion(
    documentId: string,
    versionId: string,
    userId: string,
    currentLiveBytes?: Uint8Array,
    currentPlainText?: string,
  ): Promise<{
    generation: number;
    yjsSnapshot: Uint8Array;
    plainText: string;
    restoredFromVersionNumber: number;
  }> {
    let backupBytes = currentLiveBytes;
    let backupText = currentPlainText;
    if (!backupBytes) {
      const loaded = await this.loadDocumentState(documentId);
      backupBytes = Y.encodeStateAsUpdate(loaded.doc);
      backupText = extractPlainTextFromYDoc(loaded.doc);
      loaded.doc.destroy();
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "documents" WHERE id = ${documentId}::uuid FOR UPDATE`;

      const targetVersion = await tx.documentVersion.findFirst({
        where: { id: versionId, documentId },
        select: {
          id: true,
          versionNumber: true,
          yjsSnapshot: true,
          plainText: true,
        },
      });

      if (!targetVersion) {
        throw new NotFoundException('Document version not found');
      }

      const doc = await tx.document.findUnique({
        where: { id: documentId },
        select: { id: true, workspaceId: true, generation: true, isArchived: true },
      });

      if (!doc) {
        throw new NotFoundException('Document not found');
      }

      if (doc.isArchived) {
        throw new BadRequestException('Restore the archived document before restoring a version');
      }

      // Preserve current document state as an automatic pre-restore snapshot.
      if (backupBytes && backupBytes.byteLength > 0) {
        const latest = await tx.documentVersion.findFirst({
          where: { documentId },
          orderBy: { versionNumber: 'desc' },
          select: { versionNumber: true },
        });
        await tx.documentVersion.create({
          data: {
            documentId,
            createdById: userId,
            versionNumber: (latest?.versionNumber ?? 0) + 1,
            label: `Auto-save before restore to v${targetVersion.versionNumber}`,
            yjsSnapshot: Buffer.from(backupBytes),
            plainText: backupText ?? '',
          },
        });
      }

      const nextGeneration = doc.generation + 1;

      await tx.document.update({
        where: { id: documentId },
        data: {
          generation: nextGeneration,
          yjsState: targetVersion.yjsSnapshot,
          plainText: targetVersion.plainText,
          updatedById: userId,
        },
      });

      await tx.documentUpdate.deleteMany({
        where: { documentId },
      });

      await tx.activityLog.create({
        data: {
          workspaceId: doc.workspaceId,
          actorId: userId,
          action: 'document.version_restored',
          entityType: 'document',
          entityId: documentId,
          metadata: {
            restoredVersionId: targetVersion.id,
            restoredVersionNumber: targetVersion.versionNumber,
            generation: nextGeneration,
          },
        },
      });

      return {
        generation: nextGeneration,
        yjsSnapshot: new Uint8Array(targetVersion.yjsSnapshot),
        plainText: targetVersion.plainText,
        restoredFromVersionNumber: targetVersion.versionNumber,
      };
    });
  }
}

export function extractPlainTextFromYDoc(doc: Y.Doc): string {
  const parts: string[] = [];

  if (doc.share.has('default')) {
    const fragment = doc.getXmlFragment('default');
    collectXmlText(fragment, parts);
  }

  if (parts.length === 0 && doc.share.has('content')) {
    const text = doc.getText('content').toJSON();
    if (text) parts.push(text);
  }

  return parts
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function xmlTextToPlain(node: Y.XmlText): string {
  const delta = node.toDelta() as Array<{ insert?: unknown }>;
  return delta
    .map((op) => (typeof op.insert === 'string' ? op.insert : ''))
    .join('');
}

function collectXmlText(node: Y.XmlFragment | Y.XmlElement | Y.XmlText, out: string[]): void {
  if (node instanceof Y.XmlText) {
    const str = xmlTextToPlain(node);
    if (str) out.push(str);
    return;
  }

  const children = node.toArray();
  const blockTexts: string[] = [];
  for (const child of children) {
    if (child instanceof Y.XmlText) {
      const str = xmlTextToPlain(child);
      if (str) blockTexts.push(str);
    } else if (child instanceof Y.XmlElement) {
      collectXmlText(child, out);
    }
  }
  if (blockTexts.length > 0) {
    out.push(blockTexts.join(''));
  }
}
