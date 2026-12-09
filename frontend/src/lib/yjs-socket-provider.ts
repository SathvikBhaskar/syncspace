import { io, type Socket } from 'socket.io-client';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from 'y-protocols/awareness';
import * as Y from 'yjs';
import { getAccessToken, refreshSessionSingleFlight } from '@/lib/api';
import type { CollaboratorPresence, User, WorkspaceRole } from '@/types/api';

const WS_URL = (import.meta.env.VITE_WS_URL ?? 'http://localhost:3001').replace(/\/+$/, '');

export type ConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'error';

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';

export interface ProviderSnapshot {
  connectionStatus: ConnectionStatus;
  saveStatus: SaveStatus;
  generation: number;
  role: WorkspaceRole | null;
  collaborators: CollaboratorPresence[];
  errorMessage: string | null;
}

interface ProviderCallbacks {
  onSnapshot: (snapshot: ProviderSnapshot) => void;
  onVersionRestored: (payload: {
    generation: number;
    restoredFromVersionNumber: number;
    stateUpdate: Uint8Array;
  }) => void;
  onAccessRevoked: (reason: string) => void;
}

function toUint8Array(raw: unknown): Uint8Array | null {
  if (!raw) return null;
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (Array.isArray(raw)) return new Uint8Array(raw);
  if (typeof raw === 'object' && raw !== null && 'data' in raw) {
    const arr = (raw as { data: unknown }).data;
    if (Array.isArray(arr)) return new Uint8Array(arr);
  }
  return null;
}

function canEditRole(role: WorkspaceRole | null): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'EDITOR';
}

export class YjsSocketProvider {
  public readonly doc: Y.Doc;
  public readonly awareness: Awareness;

  private readonly documentId: string;
  private readonly callbacks: ProviderCallbacks;
  private socket: Socket | null = null;
  private destroyed = false;

  private connectionStatus: ConnectionStatus = 'connecting';
  private saveStatus: SaveStatus = 'saved';
  private generation = 1;
  private role: WorkspaceRole | null = null;
  private collaborators: CollaboratorPresence[] = [];
  private errorMessage: string | null = null;
  private pendingAckIds = new Set<string>();
  private hasLocalUnsyncedEdits = false;
  private awarenessTimer: number | null = null;
  private pendingAwarenessClients = new Set<number>();

  private readonly handleOnline = () => {
    if (this.destroyed) return;
    if (this.socket && !this.socket.connected) {
      this.connectionStatus = 'reconnecting';
      this.emitSnapshot();
      const token = getAccessToken();
      if (token) {
        this.socket.auth = { token };
        this.socket.connect();
      } else {
        void this.reconnectWithFreshToken();
      }
    } else if (this.socket?.connected) {
      this.connectionStatus = 'connected';
      this.emitSnapshot();
    }
  };

  private readonly handleOffline = () => {
    if (this.destroyed) return;
    this.connectionStatus = 'offline';
    if (this.socket?.connected) {
      this.socket.disconnect();
    }
    if (this.pendingAckIds.size > 0) {
      this.saveStatus = 'unsaved';
    }
    this.emitSnapshot();
  };

  constructor(
    documentId: string,
    user: User,
    initialRole: WorkspaceRole | null,
    initialGeneration: number,
    callbacks: ProviderCallbacks,
    initialStateUpdate?: Uint8Array,
  ) {
    this.documentId = documentId;
    this.role = initialRole;
    this.generation = initialGeneration;
    this.callbacks = callbacks;

    this.doc = new Y.Doc();
    if (initialStateUpdate && initialStateUpdate.byteLength > 0) {
      Y.applyUpdate(this.doc, initialStateUpdate, 'version-restore');
    }

    this.awareness = new Awareness(this.doc);
    this.awareness.setLocalStateField('user', {
      name: user.name,
      color: user.avatarColor || '#2563eb',
    });

    this.bindDocAndAwareness();
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);

    this.connectSocket();
    this.emitSnapshot();
  }

  private bindDocAndAwareness(): void {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (this.destroyed) return;
      if (
        origin === 'server-sync' ||
        origin === 'remote-update' ||
        origin === 'version-restore'
      ) {
        return;
      }

      if (!canEditRole(this.role)) {
        return;
      }

      if (this.socket?.connected) {
        const clientUpdateId = crypto.randomUUID();
        this.pendingAckIds.add(clientUpdateId);
        this.saveStatus = 'saving';
        this.emitSnapshot();
        this.socket.emit('document:update', {
          documentId: this.documentId,
          update,
          clientUpdateId,
          generation: this.generation,
        });
      } else {
        this.hasLocalUnsyncedEdits = true;
        this.saveStatus = 'unsaved';
        this.emitSnapshot();
      }
    });

    this.awareness.on(
      'update',
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        if (this.destroyed || origin === 'remote') return;
        for (const id of [...added, ...updated, ...removed]) {
          this.pendingAwarenessClients.add(id);
        }
        if (this.awarenessTimer === null) {
          this.awarenessTimer = window.setTimeout(() => {
            this.awarenessTimer = null;
            this.flushAwareness();
          }, 80);
        }
      },
    );
  }

  private flushAwareness(): void {
    if (this.destroyed || !this.socket?.connected) return;
    if (this.pendingAwarenessClients.size === 0) return;

    const clients = Array.from(this.pendingAwarenessClients);
    this.pendingAwarenessClients.clear();
    const encoded = encodeAwarenessUpdate(this.awareness, clients);

    this.socket.emit('presence:update', {
      documentId: this.documentId,
      yjsClientId: this.doc.clientID,
      awarenessUpdate: encoded,
    });
  }

  private connectSocket(): void {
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
      this.errorMessage = null;
      const sv = Y.encodeStateVector(this.doc);
      socket.emit('document:join', {
        documentId: this.documentId,
        stateVector: sv,
        yjsClientId: this.doc.clientID,
      });
    });

    socket.on('connect_error', (err: Error) => {
      if (this.destroyed) return;
      if (err.message === 'AUTH_REQUIRED' || err.message === 'AUTH_EXPIRED') {
        this.connectionStatus = 'reconnecting';
        this.emitSnapshot();
        void this.reconnectWithFreshToken();
        return;
      }
      this.connectionStatus = navigator.onLine ? 'reconnecting' : 'offline';
      this.emitSnapshot();
    });

    socket.on('disconnect', () => {
      if (this.destroyed) return;
      this.connectionStatus = navigator.onLine ? 'reconnecting' : 'offline';
      if (this.pendingAckIds.size > 0) {
        this.pendingAckIds.clear();
        this.hasLocalUnsyncedEdits = true;
        this.saveStatus = 'unsaved';
      }
      this.emitSnapshot();
    });

    socket.io.on('reconnect_attempt', () => {
      if (this.destroyed) return;
      this.connectionStatus = 'reconnecting';
      socket.auth = { token: getAccessToken() ?? '' };
      this.emitSnapshot();
    });

    socket.on(
      'document:sync-response',
      (payload: {
        documentId: string;
        generation: number;
        role: WorkspaceRole;
        update: unknown;
        stateVector: unknown;
      }) => {
        if (this.destroyed || payload.documentId !== this.documentId) return;

        const serverUpdate = toUint8Array(payload.update);
        const serverSv = toUint8Array(payload.stateVector);

        this.generation = payload.generation;
        this.role = payload.role;
        this.connectionStatus = 'connected';
        this.errorMessage = null;

        if (serverUpdate && serverUpdate.byteLength > 0) {
          Y.applyUpdate(this.doc, serverUpdate, 'server-sync');
        }

        // Push any edits created locally while temporarily disconnected if still authorized.
        if (serverSv && canEditRole(this.role)) {
          const missingOnServer = Y.encodeStateAsUpdate(this.doc, serverSv);
          this.hasLocalUnsyncedEdits = false;
          if (missingOnServer.byteLength > 2) {
            const clientUpdateId = crypto.randomUUID();
            this.pendingAckIds.add(clientUpdateId);
            this.saveStatus = 'saving';
            socket.emit('document:update', {
              documentId: this.documentId,
              update: missingOnServer,
              clientUpdateId,
              generation: this.generation,
            });
          } else if (this.pendingAckIds.size === 0) {
            this.saveStatus = 'saved';
          }
        } else {
          this.hasLocalUnsyncedEdits = false;
          this.pendingAckIds.clear();
          this.saveStatus = 'saved';
        }

        // Broadcast local cursor state immediately after join/reconnect.
        const initialAwareness = encodeAwarenessUpdate(this.awareness, [this.doc.clientID]);
        socket.emit('presence:update', {
          documentId: this.documentId,
          yjsClientId: this.doc.clientID,
          awarenessUpdate: initialAwareness,
        });

        this.emitSnapshot();
      },
    );

    socket.on(
      'document:update',
      (payload: { documentId: string; generation: number; update: unknown }) => {
        if (this.destroyed || payload.documentId !== this.documentId) return;
        if (payload.generation !== this.generation) {
          socket.emit('document:sync-request', {
            documentId: this.documentId,
            stateVector: Y.encodeStateVector(this.doc),
          });
          return;
        }
        const bytes = toUint8Array(payload.update);
        if (bytes && bytes.byteLength > 0) {
          Y.applyUpdate(this.doc, bytes, 'remote-update');
        }
      },
    );

    socket.on(
      'document:update-ack',
      (payload: { documentId: string; clientUpdateId: string | null }) => {
        if (this.destroyed || payload.documentId !== this.documentId) return;
        if (payload.clientUpdateId) {
          this.pendingAckIds.delete(payload.clientUpdateId);
        }
        if (this.pendingAckIds.size === 0 && !this.hasLocalUnsyncedEdits) {
          this.saveStatus = 'saved';
        }
        this.emitSnapshot();
      },
    );

    socket.on(
      'document:restored',
      (payload: {
        documentId: string;
        generation: number;
        restoredFromVersionNumber: number;
        stateUpdate: unknown;
      }) => {
        if (this.destroyed || payload.documentId !== this.documentId) return;
        const snapshot = toUint8Array(payload.stateUpdate);
        if (snapshot) {
          this.pendingAckIds.clear();
          this.generation = payload.generation;
          this.saveStatus = 'saved';
          this.callbacks.onVersionRestored({
            generation: payload.generation,
            restoredFromVersionNumber: payload.restoredFromVersionNumber,
            stateUpdate: snapshot,
          });
        }
      },
    );

    socket.on(
      'document:role-updated',
      (payload: { documentId: string; role: WorkspaceRole }) => {
        if (this.destroyed || payload.documentId !== this.documentId) return;
        this.role = payload.role;
        if (!canEditRole(payload.role)) {
          this.pendingAckIds.clear();
          this.saveStatus = 'saved';
        }
        this.emitSnapshot();
      },
    );

    socket.on(
      'document:access-revoked',
      (payload: { documentId: string; reason: string }) => {
        if (this.destroyed || payload.documentId !== this.documentId) return;
        this.callbacks.onAccessRevoked(payload.reason);
      },
    );

    socket.on(
      'presence:state',
      (payload: { documentId: string; collaborators: CollaboratorPresence[] }) => {
        if (this.destroyed || payload.documentId !== this.documentId) return;
        this.collaborators = payload.collaborators;
        this.emitSnapshot();
      },
    );

    socket.on(
      'presence:update',
      (payload: CollaboratorPresence & { documentId: string; awarenessUpdate?: unknown }) => {
        if (this.destroyed || payload.documentId !== this.documentId) return;
        const exists = this.collaborators.some((c) => c.socketId === payload.socketId);
        if (!exists) {
          this.collaborators = [
            ...this.collaborators,
            {
              socketId: payload.socketId,
              userId: payload.userId,
              name: payload.name,
              avatarColor: payload.avatarColor,
              role: payload.role,
              yjsClientId: payload.yjsClientId,
            },
          ];
          this.emitSnapshot();
        }

        const awarenessBytes = toUint8Array(payload.awarenessUpdate);
        if (awarenessBytes && awarenessBytes.byteLength > 0) {
          try {
            applyAwarenessUpdate(this.awareness, awarenessBytes, 'remote');
          } catch {
            // Ignore malformed peer awareness frame.
          }
        }
      },
    );

    socket.on(
      'presence:leave',
      (payload: { documentId: string; socketId: string }) => {
        if (this.destroyed || payload.documentId !== this.documentId) return;
        const leaving = this.collaborators.find((c) => c.socketId === payload.socketId);
        this.collaborators = this.collaborators.filter(
          (c) => c.socketId !== payload.socketId,
        );
        if (leaving?.yjsClientId !== undefined) {
          this.awareness.states.delete(leaving.yjsClientId);
        }
        this.emitSnapshot();
      },
    );

    socket.on(
      'document:error',
      (payload: {
        code: string;
        message: string;
        clientUpdateId?: string | null;
      }) => {
        if (this.destroyed) return;
        if (payload.clientUpdateId) {
          this.pendingAckIds.delete(payload.clientUpdateId);
        }

        if (payload.code === 'AUTH_REQUIRED' || payload.code === 'AUTH_EXPIRED') {
          this.connectionStatus = 'reconnecting';
          this.emitSnapshot();
          void this.reconnectWithFreshToken();
          return;
        }

        if (payload.code === 'STALE_GENERATION') {
          socket.emit('document:sync-request', {
            documentId: this.documentId,
            stateVector: Y.encodeStateVector(this.doc),
          });
          return;
        }

        if (payload.code === 'PERSISTENCE_FAILED') {
          this.saveStatus = 'error';
        }

        this.errorMessage = payload.message;
        if (payload.code === 'FORBIDDEN' && this.connectionStatus === 'connecting') {
          this.connectionStatus = 'error';
        }
        this.emitSnapshot();
      },
    );
  }

  private async reconnectWithFreshToken(): Promise<void> {
    if (this.destroyed) return;
    const session = await refreshSessionSingleFlight();
    if (!session || this.destroyed) {
      this.connectionStatus = 'error';
      this.errorMessage = 'Session expired. Please sign in again.';
      this.emitSnapshot();
      return;
    }

    if (this.socket) {
      this.socket.auth = { token: session.accessToken };
      if (!this.socket.connected) {
        this.socket.connect();
      }
    }
  }

  private emitSnapshot(): void {
    this.callbacks.onSnapshot({
      connectionStatus: this.connectionStatus,
      saveStatus: this.saveStatus,
      generation: this.generation,
      role: this.role,
      collaborators: this.collaborators,
      errorMessage: this.errorMessage,
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    if (this.awarenessTimer !== null) {
      clearTimeout(this.awarenessTimer);
      this.awarenessTimer = null;
    }

    if (this.socket) {
      if (this.socket.connected) {
        this.socket.emit('document:leave', { documentId: this.documentId });
      }
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }

    this.awareness.destroy();
    this.doc.destroy();
  }
}
