import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CollaborationEventsService } from '../collaboration/collaboration-events.service';
import { WorkspaceRole } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { hasPermissions, WorkspacePermission } from '../workspaces/permissions';
import type { CreateDocumentDto } from './dto/create-document.dto';
import type { UpdateDocumentDto } from './dto/update-document.dto';

export const DOCUMENT_META_SELECT = {
  id: true,
  workspaceId: true,
  parentId: true,
  createdById: true,
  updatedById: true,
  title: true,
  generation: true,
  isArchived: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface DocumentMeta {
  id: string;
  workspaceId: string;
  parentId: string | null;
  createdById: string | null;
  updatedById: string | null;
  title: string;
  generation: number;
  isArchived: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentTreeNode extends DocumentMeta {
  children: DocumentTreeNode[];
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly collabEvents?: CollaborationEventsService,
  ) {}

  async create(workspaceId: string, userId: string, dto: CreateDocumentDto): Promise<DocumentMeta> {
    const title = dto.title.trim();
    if (!title) {
      throw new BadRequestException('Document title cannot be empty');
    }

    return this.prisma.$transaction(async (tx) => {
      if (dto.parentId) {
        const parent = await tx.document.findUnique({
          where: { id: dto.parentId },
          select: { id: true, workspaceId: true, isArchived: true },
        });
        if (!parent || parent.workspaceId !== workspaceId) {
          throw new BadRequestException(
            'Parent document must exist in the same workspace',
          );
        }
        if (parent.isArchived) {
          throw new BadRequestException('Cannot create a child under an archived document');
        }
      }

      const created = await tx.document.create({
        data: {
          workspaceId,
          parentId: dto.parentId ?? null,
          createdById: userId,
          updatedById: userId,
          title,
        },
        select: DOCUMENT_META_SELECT,
      });

      await tx.activityLog.create({
        data: {
          workspaceId,
          actorId: userId,
          action: 'document.created',
          entityType: 'document',
          entityId: created.id,
          metadata: { title: created.title, parentId: created.parentId },
        },
      });

      return created;
    });
  }

  async list(workspaceId: string, includeArchived = false): Promise<DocumentMeta[]> {
    return this.prisma.document.findMany({
      where: {
        workspaceId,
        ...(includeArchived ? {} : { isArchived: false }),
      },
      orderBy: [{ createdAt: 'asc' }],
      select: DOCUMENT_META_SELECT,
    });
  }

  async getTree(workspaceId: string, includeArchived = false): Promise<DocumentTreeNode[]> {
    const docs = await this.list(workspaceId, includeArchived);
    const map = new Map<string, DocumentTreeNode>();
    const roots: DocumentTreeNode[] = [];

    for (const doc of docs) {
      map.set(doc.id, { ...doc, children: [] });
    }

    for (const node of map.values()) {
      if (node.parentId && map.has(node.parentId)) {
        map.get(node.parentId)!.children.push(node);
      } else {
        roots.push(node);
      }
    }

    return roots;
  }

  async getById(
    documentId: string,
    userId: string,
  ): Promise<DocumentMeta & { myRole: WorkspaceRole }> {
    const { doc, role } = await this.authorizeDocumentAccess(
      documentId,
      userId,
      WorkspacePermission.CONTENT_READ,
    );
    return { ...doc, myRole: role };
  }

  async update(
    documentId: string,
    userId: string,
    dto: UpdateDocumentDto,
  ): Promise<DocumentMeta> {
    const title = dto.title.trim();
    if (!title) {
      throw new BadRequestException('Document title cannot be empty');
    }

    const { doc } = await this.authorizeDocumentAccess(
      documentId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    if (doc.isArchived) {
      throw new BadRequestException('Restore an archived document before renaming it');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.document.update({
        where: { id: documentId },
        data: { title, updatedById: userId },
        select: DOCUMENT_META_SELECT,
      });

      await tx.activityLog.create({
        data: {
          workspaceId: doc.workspaceId,
          actorId: userId,
          action: 'document.updated',
          entityType: 'document',
          entityId: documentId,
          metadata: { title },
        },
      });

      return updated;
    });
  }

  async move(
    documentId: string,
    userId: string,
    targetParentId: string | null,
  ): Promise<DocumentMeta> {
    if (targetParentId === documentId) {
      throw new BadRequestException('A document cannot be its own parent');
    }

    const { doc } = await this.authorizeDocumentAccess(
      documentId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    return this.prisma.$transaction(async (tx) => {
      if (targetParentId !== null) {
        const targetParent = await tx.document.findUnique({
          where: { id: targetParentId },
          select: { id: true, workspaceId: true, parentId: true, isArchived: true },
        });

        if (!targetParent || targetParent.workspaceId !== doc.workspaceId) {
          throw new BadRequestException(
            'Target parent document must belong to the same workspace',
          );
        }
        if (targetParent.isArchived) {
          throw new BadRequestException('Cannot move a document under an archived parent');
        }

        // Walk ancestor chain from targetParentId upward to prevent cycles.
        let cursorId: string | null = targetParent.parentId;
        const visited = new Set<string>([targetParent.id]);
        let hops = 0;

        while (cursorId !== null) {
          if (cursorId === documentId) {
            throw new BadRequestException(
              'Cannot move a document into its own descendant subtree',
            );
          }
          if (visited.has(cursorId) || hops > 256) {
            throw new BadRequestException('Invalid document hierarchy detected');
          }
          visited.add(cursorId);
          hops += 1;

          const ancestor = await tx.document.findUnique({
            where: { id: cursorId },
            select: { parentId: true, workspaceId: true },
          });
          if (!ancestor || ancestor.workspaceId !== doc.workspaceId) {
            break;
          }
          cursorId = ancestor.parentId;
        }
      }

      const moved = await tx.document.update({
        where: { id: documentId },
        data: { parentId: targetParentId, updatedById: userId },
        select: DOCUMENT_META_SELECT,
      });

      await tx.activityLog.create({
        data: {
          workspaceId: doc.workspaceId,
          actorId: userId,
          action: 'document.moved',
          entityType: 'document',
          entityId: documentId,
          metadata: { parentId: targetParentId },
        },
      });

      return moved;
    });
  }

  async archive(documentId: string, userId: string): Promise<DocumentMeta> {
    const { doc } = await this.authorizeDocumentAccess(
      documentId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    if (doc.isArchived) {
      return doc;
    }

    const archived = await this.prisma.$transaction(async (tx) => {
      const updatedDoc = await tx.document.update({
        where: { id: documentId },
        data: {
          isArchived: true,
          archivedAt: new Date(),
          updatedById: userId,
        },
        select: DOCUMENT_META_SELECT,
      });

      await tx.activityLog.create({
        data: {
          workspaceId: doc.workspaceId,
          actorId: userId,
          action: 'document.archived',
          entityType: 'document',
          entityId: documentId,
        },
      });

      return updatedDoc;
    });

    this.collabEvents?.emitDocumentArchiveChanged({
      documentId,
      workspaceId: doc.workspaceId,
      isArchived: true,
    });

    return archived;
  }

  async restore(documentId: string, userId: string): Promise<DocumentMeta> {
    const { doc } = await this.authorizeDocumentAccess(
      documentId,
      userId,
      WorkspacePermission.CONTENT_WRITE,
    );

    if (!doc.isArchived) {
      return doc;
    }

    const restored = await this.prisma.$transaction(async (tx) => {
      let nextParentId = doc.parentId;
      if (nextParentId) {
        const parent = await tx.document.findUnique({
          where: { id: nextParentId },
          select: { isArchived: true, workspaceId: true },
        });
        if (!parent || parent.isArchived || parent.workspaceId !== doc.workspaceId) {
          nextParentId = null;
        }
      }

      const updatedDoc = await tx.document.update({
        where: { id: documentId },
        data: {
          isArchived: false,
          archivedAt: null,
          parentId: nextParentId,
          updatedById: userId,
        },
        select: DOCUMENT_META_SELECT,
      });

      await tx.activityLog.create({
        data: {
          workspaceId: doc.workspaceId,
          actorId: userId,
          action: 'document.restored',
          entityType: 'document',
          entityId: documentId,
        },
      });

      return updatedDoc;
    });

    this.collabEvents?.emitDocumentArchiveChanged({
      documentId,
      workspaceId: doc.workspaceId,
      isArchived: false,
    });

    return restored;
  }

  async remove(
    documentId: string,
    userId: string,
  ): Promise<{ deleted: true; id: string }> {
    const { doc } = await this.authorizeDocumentAccess(
      documentId,
      userId,
      WorkspacePermission.WORKSPACE_UPDATE,
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.document.delete({
        where: { id: documentId },
      });

      await tx.activityLog.create({
        data: {
          workspaceId: doc.workspaceId,
          actorId: userId,
          action: 'document.deleted',
          entityType: 'document',
          entityId: documentId,
          metadata: { title: doc.title },
        },
      });
    });

    this.collabEvents?.emitDocumentDeleted({
      documentId,
      workspaceId: doc.workspaceId,
    });

    return { deleted: true, id: documentId };
  }

  async authorizeDocumentAccess(
    documentId: string,
    userId: string,
    requiredPermission: WorkspacePermission,
  ): Promise<{ doc: DocumentMeta; role: WorkspaceRole }> {
    const doc = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: DOCUMENT_META_SELECT,
    });

    if (!doc) {
      throw new NotFoundException('Document not found');
    }

    const membership = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: doc.workspaceId,
          userId,
        },
      },
      select: { role: true },
    });

    if (!membership) {
      throw new ForbiddenException('You do not have access to this workspace document');
    }

    if (!hasPermissions(membership.role, [requiredPermission])) {
      throw new ForbiddenException('Insufficient permissions for this document operation');
    }

    return { doc, role: membership.role };
  }
}
