import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import type { WorkspaceRole } from '../generated/prisma/client';
import { hasPermissions, WorkspacePermission } from '../workspaces/permissions';
import {
  CollaborationAuthService,
  type SocketUserContext,
} from './collaboration-auth.service';
import { CollaborationEventsService } from './collaboration-events.service';
import { CollaborationProfiler } from './collaboration-profiler';
import {
  BatchAuthorizationError,
  DocumentRoomManager,
  MalformedYjsUpdateError,
  MAX_UPDATE_BYTES,
  RoomBackpressureError,
  StaleGenerationError,
} from './document-room.manager';
import { PresenceService } from './presence.service';

interface SocketSessionState {
  user: AuthenticatedUser;
  expMs: number;
  revoked?: boolean;
  rooms: Map<string, { workspaceId: string; role: WorkspaceRole }>;
  boardRooms: Map<string, { workspaceId: string; role: WorkspaceRole }>;
  updateTimestamps: number[];
  presenceTimestamps: number[];
}

interface AuthenticatedSocketData {
  authSession?: SocketUserContext;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UPDATE_RATE_LIMIT_PER_SEC = 60;
const PRESENCE_RATE_LIMIT_PER_SEC = 30;
const MAX_PRESENCE_PAYLOAD_BYTES = 8 * 1024;

@WebSocketGateway({
  namespace: '/collaboration',
  maxHttpBufferSize: 512 * 1024,
  cors: {
    origin: true,
    credentials: true,
  },
})
export class CollaborationGateway
  implements
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleInit,
    OnModuleDestroy
{
  @WebSocketServer()
  server: Namespace;

  private readonly logger = new Logger(CollaborationGateway.name);
  private readonly socketSessions = new Map<string, SocketSessionState>();
  private readonly unsubscribers: Array<() => void> = [];

  constructor(
    private readonly authService: CollaborationAuthService,
    private readonly roomManager: DocumentRoomManager,
    private readonly presenceService: PresenceService,
    private readonly collabEvents: CollaborationEventsService,
    private readonly profiler: CollaborationProfiler,
  ) {}

  afterInit(server: Namespace): void {
    // Authenticate at namespace middleware stage so `connect` only fires
    // after the socket session is verified and ready to accept `document:join`.
    server.use((client, next) => {
      if (!this.authService.isOriginAllowed(client.handshake.headers?.origin)) {
        next(new Error('ORIGIN_FORBIDDEN'));
        return;
      }

      void this.authService
        .authenticateSocket(client)
        .then((auth) => {
          if (!auth) {
            next(new Error('AUTH_REQUIRED'));
            return;
          }
          (client.data as AuthenticatedSocketData).authSession = auth;
          next();
        })
        .catch(() => {
          next(new Error('AUTH_REQUIRED'));
        });
    });
  }

  onModuleInit(): void {
    this.unsubscribers.push(
      this.collabEvents.onMemberRoleUpdated(({ workspaceId, userId, role }) => {
        void this.handleMemberRoleUpdated(workspaceId, userId, role);
      }),
      this.collabEvents.onMemberRemoved(({ workspaceId, userId }) => {
        void this.handleMemberRemoved(workspaceId, userId);
      }),
      this.collabEvents.onDocumentDeleted(({ documentId }) => {
        void this.handleDocumentDeleted(documentId);
      }),
      this.collabEvents.onBoardChanged((event) => {
        this.server?.to(this.boardRoomName(event.boardId)).emit('board:event', event);
        if (event.type === 'board.deleted') {
          void this.handleBoardDeleted(event.boardId);
        }
      }),
      this.collabEvents.onNotificationCreated((payload) => {
        this.server?.to(this.userRoomName(payload.userId)).emit('notification:new', payload);
      }),
      this.collabEvents.onNotificationRead((payload) => {
        this.server?.to(this.userRoomName(payload.userId)).emit('notification:read', payload);
      }),
      this.collabEvents.onNotificationReadAll((payload) => {
        this.server?.to(this.userRoomName(payload.userId)).emit('notification:read-all', payload);
      }),
      this.collabEvents.onCommentChanged((payload) => {
        if (payload.entityType === 'document') {
          this.server?.to(this.roomName(payload.entityId)).emit('comment:event', payload);
        }
      }),
      this.collabEvents.onSessionsRevoked(({ userId, reason }) => {
        void this.handleSessionsRevoked(userId, reason);
      }),
      this.collabEvents.onDocumentArchiveChanged(({ documentId, isArchived }) => {
        this.roomManager.setRoomArchived(documentId, isArchived);
      }),
    );
  }

  onModuleDestroy(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
  }

  handleConnection(client: Socket): void {
    const auth = (client.data as AuthenticatedSocketData | undefined)?.authSession;
    if (!auth) {
      this.emitError(client, 'AUTH_REQUIRED', 'Authentication required');
      client.disconnect(true);
      return;
    }

    this.socketSessions.set(client.id, {
      user: auth.user,
      expMs: auth.expMs,
      rooms: new Map(),
      boardRooms: new Map(),
      updateTimestamps: [],
      presenceTimestamps: [],
    });

    void client.join(this.userRoomName(auth.user.id));
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const session = this.socketSessions.get(client.id);
    if (!session) return;

    const joinedDocIds = Array.from(session.rooms.keys());
    this.socketSessions.delete(client.id);

    for (const documentId of joinedDocIds) {
      this.roomManager.leaveRoom(documentId, client.id);
      await this.presenceService.removeSocket(documentId, client.id);
      this.server?.to(this.roomName(documentId)).emit('presence:leave', {
        documentId,
        socketId: client.id,
        userId: session.user.id,
      });
    }
  }

  @SubscribeMessage('document:join')
  async handleJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    payload: {
      documentId?: string;
      stateVector?: Uint8Array | Buffer | number[];
      yjsClientId?: number;
    },
  ): Promise<void> {
    const session = this.requireActiveSession(client);
    if (!session) return;

    const documentId = payload?.documentId;
    if (!documentId || !UUID_REGEX.test(documentId)) {
      this.emitError(client, 'INVALID_PAYLOAD', 'Valid documentId is required');
      return;
    }

    const authz = await this.authService.authorizeDocumentJoin(documentId, session.user.id);
    if (!authz) {
      this.emitError(client, 'FORBIDDEN', 'You do not have access to this document');
      return;
    }

    try {
      const room = await this.roomManager.joinRoom(documentId, client.id);
      session.rooms.set(documentId, {
        workspaceId: authz.workspaceId,
        role: authz.role,
      });

      await client.join(this.roomName(documentId));

      const clientSv = toUint8Array(payload?.stateVector);
      const syncUpdate = this.roomManager.encodeSyncDiff(room, clientSv ?? undefined);
      const serverSv = this.roomManager.encodeStateVector(room);

      await this.presenceService.upsert(documentId, {
        socketId: client.id,
        userId: session.user.id,
        name: session.user.name,
        avatarColor: session.user.avatarColor,
        role: authz.role,
        yjsClientId: typeof payload?.yjsClientId === 'number' ? payload.yjsClientId : undefined,
        updatedAt: Date.now(),
      });

      const collaborators = await this.presenceService.listRoom(documentId);

      client.emit('document:sync-response', {
        documentId,
        generation: room.generation,
        role: authz.role,
        isArchived: room.isArchived,
        update: Buffer.from(syncUpdate),
        stateVector: Buffer.from(serverSv),
      });

      this.server.to(this.roomName(documentId)).emit('presence:state', {
        documentId,
        collaborators,
      });
    } catch (err) {
      this.logger.warn(
        `Join failed for document ${documentId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      this.emitError(client, 'JOIN_FAILED', 'Unable to join document room');
    }
  }

  @SubscribeMessage('document:leave')
  async handleLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { documentId?: string },
  ): Promise<void> {
    const session = this.socketSessions.get(client.id);
    const documentId = payload?.documentId;
    if (!session || !documentId) return;

    session.rooms.delete(documentId);
    await client.leave(this.roomName(documentId));
    this.roomManager.leaveRoom(documentId, client.id);
    await this.presenceService.removeSocket(documentId, client.id);

    this.server.to(this.roomName(documentId)).emit('presence:leave', {
      documentId,
      socketId: client.id,
      userId: session.user.id,
    });
  }

  @SubscribeMessage('document:sync-request')
  async handleSyncRequest(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    payload: { documentId?: string; stateVector?: Uint8Array | Buffer | number[] },
  ): Promise<void> {
    const session = this.requireActiveSession(client);
    if (!session) return;

    const documentId = payload?.documentId;
    if (!documentId || !session.rooms.has(documentId)) {
      this.emitError(client, 'NOT_IN_ROOM', 'Join the document room before syncing');
      return;
    }

    const room = await this.roomManager.joinRoom(documentId, client.id);
    const clientSv = toUint8Array(payload?.stateVector);
    const syncUpdate = this.roomManager.encodeSyncDiff(room, clientSv ?? undefined);
    const serverSv = this.roomManager.encodeStateVector(room);

    client.emit('document:sync-response', {
      documentId,
      generation: room.generation,
      role: session.rooms.get(documentId)!.role,
      isArchived: room.isArchived,
      update: Buffer.from(syncUpdate),
      stateVector: Buffer.from(serverSv),
    });
  }

  @SubscribeMessage('document:update')
  async handleDocumentUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    payload: {
      documentId?: string;
      update?: Uint8Array | Buffer | number[];
      clientUpdateId?: string;
      generation?: number;
    },
  ): Promise<void> {
    const prof = this.profiler.enabled;
    const handlerStart = prof ? performance.now() : 0;

    const session = this.requireActiveSession(client);
    if (!session) return;

    if (!this.checkRateLimit(session.updateTimestamps, UPDATE_RATE_LIMIT_PER_SEC)) {
      this.emitError(
        client,
        'RATE_LIMITED',
        'Document update rate limit exceeded',
        payload?.documentId,
        payload?.clientUpdateId,
      );
      return;
    }

    const documentId = payload?.documentId;
    if (!documentId || !UUID_REGEX.test(documentId)) {
      this.emitError(client, 'INVALID_PAYLOAD', 'Valid documentId is required');
      return;
    }

    const roomMembership = session.rooms.get(documentId);
    if (!roomMembership) {
      this.emitError(
        client,
        'NOT_IN_ROOM',
        'Join the document room before sending updates',
        documentId,
        payload?.clientUpdateId,
      );
      return;
    }

    const isSequential = this.roomManager.getBatchConfig().mode === 'sequential';
    if (isSequential) {
      // Sequential mode preserves pre-enqueue per-message live PostgreSQL lookup for baseline parity.
      const authStart = prof ? performance.now() : 0;
      const liveRole = await this.authService.getLiveRole(
        roomMembership.workspaceId,
        session.user.id,
      );
      if (prof) {
        this.profiler.recordStage('authLookupMs', performance.now() - authStart);
      }
      if (!liveRole) {
        session.rooms.delete(documentId);
        await client.leave(this.roomName(documentId));
        this.roomManager.leaveRoom(documentId, client.id);
        await this.presenceService.removeSocket(documentId, client.id);
        client.emit('document:access-revoked', {
          documentId,
          reason: 'Workspace membership removed',
        });
        return;
      }

      roomMembership.role = liveRole;
    }

    if (!hasPermissions(roomMembership.role, [WorkspacePermission.CONTENT_WRITE])) {
      this.emitError(
        client,
        'FORBIDDEN',
        'Read-only members cannot modify documents',
        documentId,
        payload?.clientUpdateId,
      );
      return;
    }

    const updateBytes = toUint8Array(payload?.update);
    if (!updateBytes || updateBytes.byteLength === 0) {
      this.emitError(
        client,
        'INVALID_PAYLOAD',
        'Binary Yjs update payload is required',
        documentId,
        payload?.clientUpdateId,
      );
      return;
    }

    if (updateBytes.byteLength > MAX_UPDATE_BYTES) {
      this.emitError(
        client,
        'PAYLOAD_TOO_LARGE',
        `Update exceeds maximum size of ${MAX_UPDATE_BYTES} bytes`,
        documentId,
        payload?.clientUpdateId,
      );
      return;
    }

    try {
      const result = await this.roomManager.applyAndPersistUpdate(
        documentId,
        session.user.id,
        updateBytes,
        payload?.generation,
        {
          checkSessionAlive: () =>
            !session.revoked && Date.now() < session.expMs && session.rooms.has(documentId),
        },
      );

      client.emit('document:update-ack', {
        documentId,
        clientUpdateId: payload?.clientUpdateId ?? null,
        updateId: result.updateId,
        generation: result.generation,
        duplicate: result.duplicate,
        persisted: true,
      });
      if (prof) {
        this.profiler.recordStage('ackLatencyMs', performance.now() - handlerStart);
      }

      if (!result.duplicate) {
        client.to(this.roomName(documentId)).emit('document:update', {
          documentId,
          generation: result.generation,
          update: Buffer.from(result.appliedUpdate),
          authorId: session.user.id,
        });
        if (prof) {
          this.profiler.recordStage('broadcastLatencyMs', performance.now() - handlerStart);
        }
      }
    } catch (err) {
      if (err instanceof BatchAuthorizationError) {
        if (err.code === 'ACCESS_REVOKED') {
          session.rooms.delete(documentId);
          await client.leave(this.roomName(documentId));
          this.roomManager.leaveRoom(documentId, client.id);
          await this.presenceService.removeSocket(documentId, client.id);
          client.emit('document:access-revoked', {
            documentId,
            reason: err.message,
          });
          return;
        }
        if (err.code === 'AUTH_EXPIRED') {
          this.emitError(client, 'AUTH_EXPIRED', err.message, documentId, payload?.clientUpdateId);
          client.disconnect(true);
          return;
        }
        this.emitError(client, 'FORBIDDEN', err.message, documentId, payload?.clientUpdateId);
        return;
      }
      if (err instanceof StaleGenerationError) {
        this.emitError(
          client,
          'STALE_GENERATION',
          err.message,
          documentId,
          payload?.clientUpdateId,
          { currentGeneration: err.currentGeneration },
        );
        return;
      }
      if (err instanceof MalformedYjsUpdateError) {
        this.emitError(
          client,
          'MALFORMED_UPDATE',
          'Malformed Yjs binary update',
          documentId,
          payload?.clientUpdateId,
        );
        return;
      }
      if (err instanceof RoomBackpressureError) {
        this.emitError(
          client,
          'QUEUE_FULL',
          err.message,
          documentId,
          payload?.clientUpdateId,
        );
        return;
      }

      this.logger.error(
        `Durable persistence failed for ${documentId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      this.emitError(
        client,
        'PERSISTENCE_FAILED',
        'Failed to durably persist document update',
        documentId,
        payload?.clientUpdateId,
      );
    }
  }

  @SubscribeMessage('presence:update')
  async handlePresenceUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    payload: {
      documentId?: string;
      yjsClientId?: number;
      awarenessUpdate?: Uint8Array | Buffer | number[];
      cursor?: unknown;
    },
  ): Promise<void> {
    const session = this.requireActiveSession(client);
    if (!session) return;

    if (!this.checkRateLimit(session.presenceTimestamps, PRESENCE_RATE_LIMIT_PER_SEC)) {
      return;
    }

    const documentId = payload?.documentId;
    if (!documentId) return;

    const roomMembership = session.rooms.get(documentId);
    if (!roomMembership) return;

    const awarenessBytes = toUint8Array(payload?.awarenessUpdate);
    if (awarenessBytes && awarenessBytes.byteLength > MAX_PRESENCE_PAYLOAD_BYTES) {
      this.emitError(client, 'PAYLOAD_TOO_LARGE', 'Presence payload too large', documentId);
      return;
    }

    // Bind identity strictly to the authenticated server session (never trust forged client names).
    const safeIdentity = {
      userId: session.user.id,
      name: session.user.name,
      avatarColor: session.user.avatarColor,
      role: roomMembership.role,
    };

    await this.presenceService.upsert(documentId, {
      socketId: client.id,
      ...safeIdentity,
      yjsClientId: typeof payload?.yjsClientId === 'number' ? payload.yjsClientId : undefined,
      cursor: payload?.cursor ?? null,
      updatedAt: Date.now(),
    });

    client.to(this.roomName(documentId)).emit('presence:update', {
      documentId,
      socketId: client.id,
      ...safeIdentity,
      yjsClientId: typeof payload?.yjsClientId === 'number' ? payload.yjsClientId : undefined,
      awarenessUpdate: awarenessBytes ? Buffer.from(awarenessBytes) : undefined,
      cursor: payload?.cursor ?? null,
    });
  }

  @SubscribeMessage('board:join')
  async handleBoardJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { boardId?: string },
  ): Promise<void> {
    const session = this.requireActiveSession(client);
    if (!session) return;

    const boardId = payload?.boardId;
    if (!boardId || !UUID_REGEX.test(boardId)) {
      client.emit('board:error', {
        code: 'INVALID_PAYLOAD',
        message: 'Valid boardId is required',
      });
      return;
    }

    const authz = await this.authService.authorizeBoardJoin(boardId, session.user.id);
    if (!authz) {
      client.emit('board:error', {
        code: 'FORBIDDEN',
        message: 'You do not have access to this board',
        boardId,
      });
      return;
    }

    session.boardRooms.set(boardId, {
      workspaceId: authz.workspaceId,
      role: authz.role,
    });
    await client.join(this.boardRoomName(boardId));

    client.emit('board:joined', {
      boardId: authz.boardId,
      workspaceId: authz.workspaceId,
      role: authz.role,
      isArchived: authz.isArchived,
    });
  }

  @SubscribeMessage('board:leave')
  async handleBoardLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { boardId?: string },
  ): Promise<void> {
    const session = this.socketSessions.get(client.id);
    const boardId = payload?.boardId;
    if (!session || !boardId) return;

    session.boardRooms.delete(boardId);
    await client.leave(this.boardRoomName(boardId));
  }

  broadcastVersionRestored(
    documentId: string,
    payload: {
      generation: number;
      yjsSnapshot: Uint8Array;
      restoredFromVersionNumber: number;
    },
  ): void {
    this.server?.to(this.roomName(documentId)).emit('document:restored', {
      documentId,
      generation: payload.generation,
      restoredFromVersionNumber: payload.restoredFromVersionNumber,
      stateUpdate: Buffer.from(payload.yjsSnapshot),
    });
  }

  private async handleMemberRoleUpdated(
    workspaceId: string,
    userId: string,
    role: WorkspaceRole,
  ): Promise<void> {
    for (const [socketId, session] of this.socketSessions.entries()) {
      if (session.user.id !== userId) continue;

      for (const [documentId, meta] of session.rooms.entries()) {
        if (meta.workspaceId !== workspaceId) continue;
        meta.role = role;

        const socket = this.getSocketById(socketId);
        socket?.emit('document:role-updated', { documentId, role });

        await this.presenceService.upsert(documentId, {
          socketId,
          userId: session.user.id,
          name: session.user.name,
          avatarColor: session.user.avatarColor,
          role,
          updatedAt: Date.now(),
        });

        const collaborators = await this.presenceService.listRoom(documentId);
        this.server?.to(this.roomName(documentId)).emit('presence:state', {
          documentId,
          collaborators,
        });
      }

      for (const [boardId, meta] of session.boardRooms.entries()) {
        if (meta.workspaceId !== workspaceId) continue;
        meta.role = role;
        const socket = this.getSocketById(socketId);
        socket?.emit('board:role-updated', { boardId, workspaceId, role });
      }
    }
  }

  private async handleMemberRemoved(workspaceId: string, userId: string): Promise<void> {
    for (const [socketId, session] of this.socketSessions.entries()) {
      if (session.user.id !== userId) continue;
      const socket = this.getSocketById(socketId);

      for (const [documentId, meta] of Array.from(session.rooms.entries())) {
        if (meta.workspaceId !== workspaceId) continue;
        session.rooms.delete(documentId);
        await socket?.leave(this.roomName(documentId));
        this.roomManager.leaveRoom(documentId, socketId);
        await this.presenceService.removeSocket(documentId, socketId);

        socket?.emit('document:access-revoked', {
          documentId,
          reason: 'You were removed from this workspace',
        });

        this.server?.to(this.roomName(documentId)).emit('presence:leave', {
          documentId,
          socketId,
          userId,
        });
      }

      for (const [boardId, meta] of Array.from(session.boardRooms.entries())) {
        if (meta.workspaceId !== workspaceId) continue;
        session.boardRooms.delete(boardId);
        await socket?.leave(this.boardRoomName(boardId));
        socket?.emit('board:access-revoked', {
          boardId,
          reason: 'You were removed from this workspace',
        });
      }
    }
  }

  private async handleBoardDeleted(boardId: string): Promise<void> {
    for (const [socketId, session] of this.socketSessions.entries()) {
      if (session.boardRooms.has(boardId)) {
        session.boardRooms.delete(boardId);
        await this.getSocketById(socketId)?.leave(this.boardRoomName(boardId));
      }
    }
  }

  private async handleDocumentDeleted(documentId: string): Promise<void> {
    this.server?.to(this.roomName(documentId)).emit('document:access-revoked', {
      documentId,
      reason: 'Document was deleted',
    });

    for (const [socketId, session] of this.socketSessions.entries()) {
      if (session.rooms.has(documentId)) {
        session.rooms.delete(documentId);
        await this.getSocketById(socketId)?.leave(this.roomName(documentId));
      }
    }

    await this.roomManager.evictRoom(documentId);
    await this.presenceService.clearRoom(documentId);
  }

  private async handleSessionsRevoked(userId: string, reason: string): Promise<void> {
    for (const [socketId, session] of this.socketSessions.entries()) {
      if (session.user.id !== userId) continue;
      session.revoked = true;
      const socket = this.getSocketById(socketId);

      for (const documentId of Array.from(session.rooms.keys())) {
        session.rooms.delete(documentId);
        await socket?.leave(this.roomName(documentId));
        this.roomManager.leaveRoom(documentId, socketId);
        await this.presenceService.removeSocket(documentId, socketId);
        this.server?.to(this.roomName(documentId)).emit('presence:leave', {
          documentId,
          socketId,
          userId,
        });
      }

      for (const boardId of Array.from(session.boardRooms.keys())) {
        session.boardRooms.delete(boardId);
        await socket?.leave(this.boardRoomName(boardId));
      }

      if (socket) {
        this.emitError(socket, 'AUTH_EXPIRED', reason);
        socket.disconnect(true);
      }
    }
  }

  private requireActiveSession(client: Socket): SocketSessionState | null {
    const session = this.socketSessions.get(client.id);
    if (!session) {
      this.emitError(client, 'AUTH_REQUIRED', 'Authentication required');
      client.disconnect(true);
      return null;
    }

    if (session.revoked || Date.now() >= session.expMs) {
      this.emitError(client, 'AUTH_EXPIRED', 'Access token has expired; refresh and reconnect');
      client.disconnect(true);
      return null;
    }

    return session;
  }

  private checkRateLimit(timestamps: number[], maxPerSecond: number): boolean {
    const now = Date.now();
    const cutoff = now - 1_000;
    while (timestamps.length > 0 && timestamps[0] < cutoff) {
      timestamps.shift();
    }
    if (timestamps.length >= maxPerSecond) {
      return false;
    }
    timestamps.push(now);
    return true;
  }

  private getSocketById(socketId: string): Socket | undefined {
    const socketsMap = (this.server as unknown as { sockets?: Map<string, Socket> })?.sockets;
    return socketsMap?.get(socketId);
  }

  private roomName(documentId: string): string {
    return `doc:${documentId}`;
  }

  private boardRoomName(boardId: string): string {
    return `board:${boardId}`;
  }

  private userRoomName(userId: string): string {
    return `user:${userId}`;
  }

  private emitError(
    client: Socket,
    code: string,
    message: string,
    documentId?: string,
    clientUpdateId?: string,
    extra?: Record<string, unknown>,
  ): void {
    client.emit('document:error', {
      code,
      message,
      documentId: documentId ?? null,
      clientUpdateId: clientUpdateId ?? null,
      ...extra,
    });
  }
}

function toUint8Array(input: unknown): Uint8Array | null {
  if (!input) return null;
  if (input instanceof Uint8Array) return input;
  if (Buffer.isBuffer(input)) return new Uint8Array(input);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (Array.isArray(input) && input.every((n) => typeof n === 'number')) {
    return new Uint8Array(input);
  }
  return null;
}
