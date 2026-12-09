import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { NotificationType, WorkspaceRole } from '../generated/prisma/client';

export interface MemberRoleUpdatedEvent {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}

export interface MemberRemovedEvent {
  workspaceId: string;
  userId: string;
}

export interface DocumentDeletedEvent {
  documentId: string;
  workspaceId: string;
}

export type BoardChangeEventType =
  | 'board.updated'
  | 'board.archived'
  | 'board.restored'
  | 'board.deleted'
  | 'column.created'
  | 'column.updated'
  | 'column.reordered'
  | 'column.deleted'
  | 'task.created'
  | 'task.updated'
  | 'task.moved'
  | 'task.archived'
  | 'task.restored'
  | 'task.deleted';

export interface BoardChangedEvent {
  eventId: string;
  workspaceId: string;
  boardId: string;
  type: BoardChangeEventType;
  actorId: string;
  payload: Record<string, unknown>;
}

export interface NotificationCreatedPayload {
  id: string;
  userId: string;
  workspaceId: string;
  actorId: string | null;
  type: NotificationType;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  metadata?: unknown;
  readAt: Date | null;
  createdAt: Date;
}

export interface NotificationReadEvent {
  userId: string;
  notificationId: string;
  readAt: Date;
}

export interface NotificationReadAllEvent {
  userId: string;
  readAt: Date;
}

export interface CommentChangedEvent {
  workspaceId: string;
  entityType: 'document' | 'task';
  entityId: string;
  commentId: string;
  action: 'created' | 'updated' | 'deleted' | 'resolved' | 'reopened';
}

export interface SessionsRevokedEvent {
  userId: string;
  reason: string;
}

export interface DocumentArchiveChangedEvent {
  documentId: string;
  workspaceId: string;
  isArchived: boolean;
}

@Injectable()
export class CollaborationEventsService {
  private readonly emitter = new EventEmitter();

  emitMemberRoleUpdated(payload: MemberRoleUpdatedEvent): void {
    this.emitter.emit('member.role_updated', payload);
  }

  onMemberRoleUpdated(listener: (payload: MemberRoleUpdatedEvent) => void): () => void {
    this.emitter.on('member.role_updated', listener);
    return () => this.emitter.off('member.role_updated', listener);
  }

  emitMemberRemoved(payload: MemberRemovedEvent): void {
    this.emitter.emit('member.removed', payload);
  }

  onMemberRemoved(listener: (payload: MemberRemovedEvent) => void): () => void {
    this.emitter.on('member.removed', listener);
    return () => this.emitter.off('member.removed', listener);
  }

  emitDocumentDeleted(payload: DocumentDeletedEvent): void {
    this.emitter.emit('document.deleted', payload);
  }

  onDocumentDeleted(listener: (payload: DocumentDeletedEvent) => void): () => void {
    this.emitter.on('document.deleted', listener);
    return () => this.emitter.off('document.deleted', listener);
  }

  emitBoardChanged(payload: BoardChangedEvent): void {
    this.emitter.emit('board.changed', payload);
  }

  onBoardChanged(listener: (payload: BoardChangedEvent) => void): () => void {
    this.emitter.on('board.changed', listener);
    return () => this.emitter.off('board.changed', listener);
  }

  emitNotificationCreated(payload: NotificationCreatedPayload): void {
    this.emitter.emit('notification.created', payload);
  }

  onNotificationCreated(listener: (payload: NotificationCreatedPayload) => void): () => void {
    this.emitter.on('notification.created', listener);
    return () => this.emitter.off('notification.created', listener);
  }

  emitNotificationRead(payload: NotificationReadEvent): void {
    this.emitter.emit('notification.read', payload);
  }

  onNotificationRead(listener: (payload: NotificationReadEvent) => void): () => void {
    this.emitter.on('notification.read', listener);
    return () => this.emitter.off('notification.read', listener);
  }

  emitNotificationReadAll(payload: NotificationReadAllEvent): void {
    this.emitter.emit('notification.read_all', payload);
  }

  onNotificationReadAll(listener: (payload: NotificationReadAllEvent) => void): () => void {
    this.emitter.on('notification.read_all', listener);
    return () => this.emitter.off('notification.read_all', listener);
  }

  emitCommentChanged(payload: CommentChangedEvent): void {
    this.emitter.emit('comment.changed', payload);
  }

  onCommentChanged(listener: (payload: CommentChangedEvent) => void): () => void {
    this.emitter.on('comment.changed', listener);
    return () => this.emitter.off('comment.changed', listener);
  }

  emitSessionsRevoked(payload: SessionsRevokedEvent): void {
    this.emitter.emit('user.sessions_revoked', payload);
  }

  onSessionsRevoked(listener: (payload: SessionsRevokedEvent) => void): () => void {
    this.emitter.on('user.sessions_revoked', listener);
    return () => this.emitter.off('user.sessions_revoked', listener);
  }

  emitDocumentArchiveChanged(payload: DocumentArchiveChangedEvent): void {
    this.emitter.emit('document.archive_changed', payload);
  }

  onDocumentArchiveChanged(
    listener: (payload: DocumentArchiveChangedEvent) => void,
  ): () => void {
    this.emitter.on('document.archive_changed', listener);
    return () => this.emitter.off('document.archive_changed', listener);
  }
}
