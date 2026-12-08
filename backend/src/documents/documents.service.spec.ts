import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { WorkspaceRole } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DocumentsService } from './documents.service';

describe('DocumentsService', () => {
  let service: DocumentsService;
  let prismaMock: {
    document: { findUnique: jest.Mock; findMany: jest.Mock };
    workspaceMember: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prismaMock = {
      document: { findUnique: jest.fn(), findMany: jest.fn() },
      workspaceMember: { findUnique: jest.fn() },
      $transaction: jest.fn(),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        DocumentsService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    service = moduleRef.get<DocumentsService>(DocumentsService);
  });

  it('rejects creating a document with a parent from another workspace', async () => {
    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        document: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'parent-1',
            workspaceId: 'ws-other',
            isArchived: false,
          }),
        },
      }),
    );

    await expect(
      service.create('ws-1', 'user-1', { title: 'Child', parentId: 'parent-1' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('prevents moving a document into its own descendant subtree (cycle prevention)', async () => {
    prismaMock.document.findUnique.mockResolvedValue({
      id: 'doc-a',
      workspaceId: 'ws-1',
      parentId: null,
      isArchived: false,
      title: 'Root',
      generation: 1,
      createdById: 'u1',
      updatedById: 'u1',
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prismaMock.workspaceMember.findUnique.mockResolvedValue({
      role: WorkspaceRole.EDITOR,
    });

    const txDocFindUnique = jest
      .fn()
      .mockResolvedValueOnce({
        id: 'doc-b',
        workspaceId: 'ws-1',
        parentId: 'doc-a',
        isArchived: false,
      });

    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        document: { findUnique: txDocFindUnique },
      }),
    );

    await expect(service.move('doc-a', 'u1', 'doc-b')).rejects.toThrow(BadRequestException);
  });

  it('blocks VIEWER from renaming or deleting documents and blocks non-members', async () => {
    prismaMock.document.findUnique.mockResolvedValue({
      id: 'doc-1',
      workspaceId: 'ws-1',
      parentId: null,
      isArchived: false,
      title: 'Doc',
      generation: 1,
      createdById: 'u1',
      updatedById: 'u1',
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    prismaMock.workspaceMember.findUnique.mockResolvedValue({
      role: WorkspaceRole.VIEWER,
    });

    await expect(
      service.update('doc-1', 'viewer-1', { title: 'Edited' }),
    ).rejects.toThrow(ForbiddenException);

    prismaMock.workspaceMember.findUnique.mockResolvedValue({
      role: WorkspaceRole.EDITOR,
    });

    await expect(service.remove('doc-1', 'editor-1')).rejects.toThrow(ForbiddenException);

    prismaMock.workspaceMember.findUnique.mockResolvedValue(null);
    await expect(service.getById('doc-1', 'outsider-1')).rejects.toThrow(ForbiddenException);

    prismaMock.document.findUnique.mockResolvedValue(null);
    await expect(service.getById('missing', 'u1')).rejects.toThrow(NotFoundException);
  });

  it('builds nested document tree cleanly', async () => {
    const now = new Date();
    prismaMock.document.findMany.mockResolvedValue([
      {
        id: 'root-1',
        workspaceId: 'ws-1',
        parentId: null,
        title: 'Root',
        generation: 1,
        isArchived: false,
        archivedAt: null,
        createdById: 'u1',
        updatedById: 'u1',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'child-1',
        workspaceId: 'ws-1',
        parentId: 'root-1',
        title: 'Child',
        generation: 1,
        isArchived: false,
        archivedAt: null,
        createdById: 'u1',
        updatedById: 'u1',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const tree = await service.getTree('ws-1');
    expect(tree).toHaveLength(1);
    expect(tree[0].id).toBe('root-1');
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children[0].id).toBe('child-1');
  });
});
