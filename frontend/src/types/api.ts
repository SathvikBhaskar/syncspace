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

export type TaskPriority = 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export type NotificationType =
  | 'MENTION'
  | 'INVITATION'
  | 'TASK_ASSIGNED'
  | 'TASK_UPDATED'
  | 'COMMENT_REPLY'
  | 'ROLE_CHANGED';

export interface BoardColumnMeta {
  id: string;
  boardId: string;
  name: string;
  position: number;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TaskAssigneeSummary {
  id: string;
  name: string;
  email: string;
  avatarColor: string;
  avatarUrl: string | null;
}

export interface TaskItem {
  id: string;
  workspaceId: string;
  boardId: string;
  columnId: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  labels: string[];
  position: number;
  dueDate: string | null;
  completedAt: string | null;
  isArchived: boolean;
  version: number;
  assigneeId: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  assignee: TaskAssigneeSummary | null;
  createdBy: { id: string; name: string; avatarColor: string } | null;
  _count?: { comments: number };
  board?: { id: string; name: string };
  column?: { id: string; name: string };
}

export interface BoardSummary {
  id: string;
  workspaceId: string;
  createdById: string | null;
  name: string;
  description: string | null;
  isArchived: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  columns: Array<{ id: string; name: string; position: number }>;
  _count: { tasks: number };
}

export interface BoardDetail extends Omit<BoardSummary, '_count' | 'columns'> {
  myRole: WorkspaceRole;
  columns: BoardColumnMeta[];
  tasks: TaskItem[];
}

export interface CommentAuthor {
  id: string;
  name: string;
  avatarColor: string;
  avatarUrl: string | null;
}

export interface CommentItem {
  id: string;
  workspaceId: string;
  documentId: string | null;
  taskId: string | null;
  authorId: string;
  parentId: string | null;
  body: string;
  mentionedUserIds: string[];
  editedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  author: CommentAuthor;
  replies?: CommentItem[];
}

export interface NotificationItem {
  id: string;
  userId: string;
  workspaceId: string;
  actorId: string | null;
  type: NotificationType;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
  actor?: { id: string; name: string; avatarColor: string } | null;
  workspace?: { id: string; name: string };
}

export interface SearchResultItem {
  id: string;
  type: 'document' | 'board' | 'task';
  workspaceId: string;
  title: string;
  snippet: string;
  score: number;
  updatedAt: string;
  boardId?: string | null;
  columnName?: string | null;
  priority?: string | null;
  completedAt?: string | null;
  isArchived: boolean;
}

export interface ActivityLogItem {
  id: string;
  workspaceId: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  actor: {
    id: string;
    name: string;
    avatarColor: string;
    avatarUrl?: string | null;
  } | null;
}

export interface WorkspaceDashboardData {
  recentDocuments: Array<{
    id: string;
    title: string;
    updatedAt: string;
    generation: number;
  }>;
  recentBoards: Array<{
    id: string;
    name: string;
    description: string | null;
    updatedAt: string;
    _count: { tasks: number };
  }>;
  assignedTasks: Array<TaskItem & { board: { id: string; name: string }; column: { id: string; name: string } }>;
  upcomingDeadlines: Array<
    TaskItem & {
      board: { id: string; name: string };
      assignee: { id: string; name: string; avatarColor: string } | null;
    }
  >;
  taskStats: {
    open: number;
    completed: number;
    overdue: number;
    assignedToMeOpen: number;
  };
  recentActivity: ActivityLogItem[];
  unreadNotificationsCount: number;
}
