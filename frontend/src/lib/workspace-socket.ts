import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshSessionSingleFlight } from '@/lib/api';
import type { NotificationItem, WorkspaceRole } from '@/types/api';

const WS_URL = (import.meta.env.VITE_WS_URL ?? 'http://localhost:3001').replace(/\/+$/, '');

export interface BoardRealtimeEvent {
  eventId: string;
  workspaceId: string;
  boardId: string;
  type: string;
  actorId: string;
  payload: Record<string, unknown>;
}

type BoardEventListener = (event: BoardRealtimeEvent) => void;
type BoardRevokedListener = (payload: { boardId: string; reason: string }) => void;
type BoardRoleUpdatedListener = (payload: {
  boardId: string;
  workspaceId: string;
  role: WorkspaceRole;
}) => void;
type NotificationListener = (notification: NotificationItem) => void;
type NotificationReadListener = (payload: {
  notificationId: string;
  readAt: string;
}) => void;
type VoidListener = () => void;

export class WorkspaceSocketClient {
  private socket: Socket | null = null;
  private destroyed = false;
  private joinedBoardId: string | null = null;
  private hasConnectedOnce = false;

  private readonly boardEventListeners = new Set<BoardEventListener>();
  private readonly boardRevokedListeners = new Set<BoardRevokedListener>();
  private readonly boardRoleUpdatedListeners = new Set<BoardRoleUpdatedListener>();
  private readonly notificationListeners = new Set<NotificationListener>();
  private readonly notificationReadListeners = new Set<NotificationReadListener>();
  private readonly notificationReadAllListeners = new Set<VoidListener>();
  private readonly reconnectListeners = new Set<VoidListener>();

  connect(): void {
    if (this.socket) return;
    this.destroyed = false;

    const token = getAccessToken();
    const socket = io(`${WS_URL}/collaboration`, {
      auth: { token: token ?? '' },
      forceNew: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 4000,
    });

    this.socket = socket;

    socket.on('connect', () => {
      if (this.destroyed) return;
      if (this.joinedBoardId) {
        socket.emit('board:join', { boardId: this.joinedBoardId });
      }
      if (this.hasConnectedOnce) {
        for (const cb of this.reconnectListeners) cb();
      }
      this.hasConnectedOnce = true;
    });

    socket.on('connect_error', (err: Error) => {
      if (this.destroyed) return;
      if (err.message === 'AUTH_REQUIRED' || err.message === 'AUTH_EXPIRED') {
        void this.reconnectWithFreshToken();
      }
    });

    socket.io.on('reconnect_attempt', () => {
      if (this.destroyed) return;
      socket.auth = { token: getAccessToken() ?? '' };
    });

    socket.on('board:event', (event: BoardRealtimeEvent) => {
      if (this.destroyed) return;
      for (const cb of this.boardEventListeners) cb(event);
    });

    socket.on('board:access-revoked', (payload: { boardId: string; reason: string }) => {
      if (this.destroyed) return;
      for (const cb of this.boardRevokedListeners) cb(payload);
    });

    socket.on(
      'board:role-updated',
      (payload: { boardId: string; workspaceId: string; role: WorkspaceRole }) => {
        if (this.destroyed) return;
        for (const cb of this.boardRoleUpdatedListeners) cb(payload);
      },
    );

    socket.on('notification:new', (notification: NotificationItem) => {
      if (this.destroyed) return;
      for (const cb of this.notificationListeners) cb(notification);
    });

    socket.on('notification:read', (payload: { notificationId: string; readAt: string }) => {
      if (this.destroyed) return;
      for (const cb of this.notificationReadListeners) cb(payload);
    });

    socket.on('notification:read-all', () => {
      if (this.destroyed) return;
      for (const cb of this.notificationReadAllListeners) cb();
    });
  }

  private async reconnectWithFreshToken(): Promise<void> {
    const session = await refreshSessionSingleFlight();
    if (!session || this.destroyed || !this.socket) return;
    this.socket.auth = { token: session.accessToken };
    if (!this.socket.connected) {
      this.socket.connect();
    }
  }

  joinBoard(boardId: string): () => void {
    this.joinedBoardId = boardId;
    if (this.socket?.connected) {
      this.socket.emit('board:join', { boardId });
    }
    return () => {
      if (this.joinedBoardId === boardId) {
        this.joinedBoardId = null;
      }
      if (this.socket?.connected) {
        this.socket.emit('board:leave', { boardId });
      }
    };
  }

  onBoardEvent(cb: BoardEventListener): () => void {
    this.boardEventListeners.add(cb);
    return () => this.boardEventListeners.delete(cb);
  }

  onBoardRevoked(cb: BoardRevokedListener): () => void {
    this.boardRevokedListeners.add(cb);
    return () => this.boardRevokedListeners.delete(cb);
  }

  onBoardRoleUpdated(cb: BoardRoleUpdatedListener): () => void {
    this.boardRoleUpdatedListeners.add(cb);
    return () => this.boardRoleUpdatedListeners.delete(cb);
  }

  onNotification(cb: NotificationListener): () => void {
    this.notificationListeners.add(cb);
    return () => this.notificationListeners.delete(cb);
  }

  onNotificationRead(cb: NotificationReadListener): () => void {
    this.notificationReadListeners.add(cb);
    return () => this.notificationReadListeners.delete(cb);
  }

  onNotificationReadAll(cb: VoidListener): () => void {
    this.notificationReadAllListeners.add(cb);
    return () => this.notificationReadAllListeners.delete(cb);
  }

  onReconnect(cb: VoidListener): () => void {
    this.reconnectListeners.add(cb);
    return () => this.reconnectListeners.delete(cb);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.joinedBoardId = null;
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
  }
}
