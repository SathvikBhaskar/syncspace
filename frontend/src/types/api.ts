export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'EDITOR' | 'VIEWER';

export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';

export interface User {
  id: string;
  email: string;
  name: string;
  avatarColor: string;
  avatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthSessionResponse {
  accessToken: string;
  user: User;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  myRole: WorkspaceRole;
  memberCount: number;
}

export interface WorkspaceMember {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  joinedAt: string;
  user: {
    id: string;
    email: string;
    name: string;
    avatarColor: string;
    avatarUrl: string | null;
  };
}

export interface WorkspaceInvitation {
  id: string;
  workspaceId: string;
  email: string;
  role: WorkspaceRole;
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
  invitedBy: {
    id: string;
    name: string;
    email: string;
  };
  token?: string;
  inviteUrl?: string;
}

export interface ApiErrorPayload {
  statusCode: number;
  error: string;
  message: string | string[];
  timestamp?: string;
  path?: string;
  requestId?: string | null;
}

export interface DocumentMeta {
  id: string;
  workspaceId: string;
  parentId: string | null;
  createdById: string | null;
  updatedById: string | null;
  title: string;
  generation: number;
  isArchived: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  myRole?: WorkspaceRole;
}

export interface DocumentTreeNode extends DocumentMeta {
  children: DocumentTreeNode[];
}

export interface DocumentVersionSummary {
  id: string;
  documentId: string;
  versionNumber: number;
  label: string | null;
  plainText: string;
  createdAt: string;
  createdBy: {
    id: string;
    name: string;
    email: string;
    avatarColor: string;
  } | null;
}

export interface CollaboratorPresence {
  socketId: string;
  userId: string;
  name: string;
  avatarColor: string;
  role: WorkspaceRole;
  yjsClientId?: number;
  cursor?: unknown;
  updatedAt?: number;
}
