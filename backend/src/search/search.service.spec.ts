import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { normalizeSearchQuery, SearchService } from './search.service';

describe('SearchService', () => {
  let service: SearchService;
  let prismaMock: { $queryRaw: jest.Mock };

  beforeEach(() => {
    prismaMock = {
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    service = new SearchService(prismaMock as unknown as PrismaService);
  });

  it('normalizes whitespace and rejects empty or overly long queries', () => {
    expect(normalizeSearchQuery('  sprint   architecture \t ')).toBe('sprint architecture');
    expect(() => normalizeSearchQuery('   ')).toThrow(BadRequestException);
    expect(() => normalizeSearchQuery('a'.repeat(121))).toThrow(BadRequestException);
  });

  it('rejects unsupported entity type filters and clamps pagination limits cleanly', async () => {
    await expect(
      service.searchWorkspace('ws-1', 'roadmap', { type: 'invalid' as 'all' }),
    ).rejects.toThrow(BadRequestException);

    const res = await service.searchWorkspace('ws-1', 'roadmap', {
      type: 'document',
      limit: 500,
      offset: -5,
    });

    expect(res.limit).toBe(50);
    expect(res.offset).toBe(0);
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
