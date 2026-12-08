import type { RedisService } from '../redis/redis.service';
import { PresenceService } from './presence.service';

describe('PresenceService', () => {
  it('upserts presence with TTL and prunes stale records on list', async () => {
    const hdel = jest.fn().mockResolvedValue(1);
    const exec = jest.fn().mockResolvedValue([]);
    const expire = jest.fn().mockReturnValue({ exec });
    const hset = jest.fn().mockReturnValue({ expire });

    const redisMock = {
      client: {
        multi: () => ({ hset }),
        hdel,
        del: jest.fn(),
        hgetall: jest.fn().mockResolvedValue({
          'sock-fresh': JSON.stringify({
            socketId: 'sock-fresh',
            userId: 'u1',
            name: 'Alice',
            avatarColor: '#2563eb',
            role: 'OWNER',
            updatedAt: Date.now(),
          }),
          'sock-stale': JSON.stringify({
            socketId: 'sock-stale',
            userId: 'u2',
            name: 'Stale Bob',
            avatarColor: '#059669',
            role: 'EDITOR',
            updatedAt: Date.now() - 120_000,
          }),
        }),
      },
    } as unknown as RedisService;

    const service = new PresenceService(redisMock);
    await service.upsert('doc-1', {
      socketId: 'sock-fresh',
      userId: 'u1',
      name: 'Alice',
      avatarColor: '#2563eb',
      role: 'OWNER',
      updatedAt: Date.now(),
    });

    expect(expire).toHaveBeenCalledWith('syncspace:presence:doc:doc-1', 90);

    const active = await service.listRoom('doc-1');
    expect(active).toHaveLength(1);
    expect(active[0].socketId).toBe('sock-fresh');
    expect(hdel).toHaveBeenCalledWith('syncspace:presence:doc:doc-1', 'sock-stale');
  });
});
