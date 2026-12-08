import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { WorkspaceRole } from '../generated/prisma/client';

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
}
