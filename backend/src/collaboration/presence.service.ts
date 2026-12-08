import { Injectable, Logger } from '@nestjs/common';
import type { WorkspaceRole } from '../generated/prisma/client';
import { RedisService } from '../redis/redis.service';

export interface PresenceRecord {
  socketId: string;
  userId: string;
  name: string;
  avatarColor: string;
  role: WorkspaceRole;
  yjsClientId?: number;
  cursor?: unknown;
  updatedAt: number;
}

const PRESENCE_TTL_SECONDS = 90;
const PRESENCE_STALE_MS = 90_000;

@Injectable()
export class PresenceService {
  private readonly logger = new Logger(PresenceService.name);

  constructor(private readonly redis: RedisService) {}

  private roomKey(documentId: string): string {
    return `syncspace:presence:doc:${documentId}`;
  }

  async upsert(documentId: string, record: PresenceRecord): Promise<void> {
    try {
      const key = this.roomKey(documentId);
      const serialized = JSON.stringify({
        socketId: record.socketId,
        userId: record.userId,
        name: record.name,
        avatarColor: record.avatarColor,
        role: record.role,
        yjsClientId: record.yjsClientId,
        cursor: record.cursor,
        updatedAt: record.updatedAt,
      });

      await this.redis.client
        .multi()
        .hset(key, record.socketId, serialized)
        .expire(key, PRESENCE_TTL_SECONDS)
        .exec();
    } catch (err) {
      this.logger.warn(
        `Failed to update Redis presence for ${documentId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async removeSocket(documentId: string, socketId: string): Promise<void> {
    try {
      await this.redis.client.hdel(this.roomKey(documentId), socketId);
    } catch (err) {
      this.logger.warn(
        `Failed to remove Redis presence for ${documentId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async clearRoom(documentId: string): Promise<void> {
    try {
      await this.redis.client.del(this.roomKey(documentId));
    } catch (err) {
      this.logger.warn(
        `Failed to clear Redis presence for ${documentId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async listRoom(documentId: string): Promise<PresenceRecord[]> {
    try {
      const key = this.roomKey(documentId);
      const raw = await this.redis.client.hgetall(key);
      const now = Date.now();
      const staleSocketIds: string[] = [];
      const active: PresenceRecord[] = [];

      for (const [socketId, json] of Object.entries(raw)) {
        try {
          const parsed = JSON.parse(json) as PresenceRecord;
          if (now - parsed.updatedAt > PRESENCE_STALE_MS) {
            staleSocketIds.push(socketId);
          } else {
            active.push(parsed);
          }
        } catch {
          staleSocketIds.push(socketId);
        }
      }

      if (staleSocketIds.length > 0) {
        await this.redis.client.hdel(key, ...staleSocketIds);
      }

      return active;
    } catch (err) {
      this.logger.warn(
        `Failed to list Redis presence for ${documentId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return [];
    }
  }
}
