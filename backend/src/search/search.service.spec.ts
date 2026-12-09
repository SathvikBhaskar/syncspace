import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { buildSafePrefixTsQuery, normalizeSearchQuery, SearchService } from './search.service';

describe('SearchService', () => {
  let service: SearchService;
  let prismaMock: {
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };

  beforeEach(() => {
    const txMock = {
      $executeRawUnsafe: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    prismaMock = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn().mockImplementation(async (fn) => fn(txMock)),
    };
    service = new SearchService(prismaMock as unknown as PrismaService);
  });

  it('normalizes whitespace and rejects empty or overly long queries', () => {
    expect(normalizeSearchQuery('  sprint   architecture \t ')).toBe('sprint architecture');
    expect(() => normalizeSearchQuery('   ')).toThrow(BadRequestException);
    expect(() => normalizeSearchQuery('a'.repeat(121))).toThrow(BadRequestException);
    expect(buildSafePrefixTsQuery('the kubernetes release!')).toBe('kubernetes:* & release:*');
    expect(buildSafePrefixTsQuery('the and')).toBe('');
  });

  it('rejects unsupported entity type filters, clamps pagination limits, and short-circuits trigram fallback when FTS fills limit', async () => {
    await expect(
      service.searchWorkspace('ws-1', 'roadmap', { type: 'invalid' as 'all' }),
    ).rejects.toThrow(BadRequestException);

    prismaMock.$queryRaw.mockResolvedValueOnce(
      Array.from({ length: 50 }, (_, idx) => ({
        id: `doc-${idx}`,
        type: 'document',
        workspaceId: 'ws-1',
        title: `Roadmap ${idx}`,
        snippet: 'match',
        score: 1.5,
        updatedAt: new Date(),
        boardId: null,
        columnName: null,
        priority: null,
        completedAt: null,
        isArchived: false,
      })),
    );

    const res = await service.searchWorkspace('ws-1', 'roadmap', {
      type: 'document',
      limit: 500,
      offset: -5,
    });

    expect(res.limit).toBe(50);
    expect(res.offset).toBe(0);
    expect(res.totalReturned).toBe(50);
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('runs trigram fallback cleanly when Stage 1 FTS returns fewer rows than limit', async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    const res = await service.searchWorkspace('ws-1', 'kubernets', { limit: 10 });
    expect(res.totalReturned).toBe(0);
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
  });
});
