import { WorkspaceRole } from '../generated/prisma/client';

export enum WorkspacePermission {
  WORKSPACE_READ = 'workspace:read',
  WORKSPACE_UPDATE = 'workspace:update',
  WORKSPACE_DELETE = 'workspace:delete',
  OWNERSHIP_TRANSFER = 'workspace:transfer_ownership',
  MEMBERS_READ = 'members:read',
  MEMBERS_INVITE = 'members:invite',
  MEMBERS_UPDATE_ROLE = 'members:update_role',
  MEMBERS_REMOVE = 'members:remove',
  CONTENT_READ = 'content:read',
  CONTENT_WRITE = 'content:write',
}

export const ROLE_PERMISSIONS: Record<WorkspaceRole, ReadonlySet<WorkspacePermission>> = {
  OWNER: new Set([
    WorkspacePermission.WORKSPACE_READ,
    WorkspacePermission.WORKSPACE_UPDATE,
    WorkspacePermission.WORKSPACE_DELETE,
    WorkspacePermission.OWNERSHIP_TRANSFER,
    WorkspacePermission.MEMBERS_READ,
    WorkspacePermission.MEMBERS_INVITE,
    WorkspacePermission.MEMBERS_UPDATE_ROLE,
    WorkspacePermission.MEMBERS_REMOVE,
    WorkspacePermission.CONTENT_READ,
    WorkspacePermission.CONTENT_WRITE,
  ]),
  ADMIN: new Set([
    WorkspacePermission.WORKSPACE_READ,
    WorkspacePermission.WORKSPACE_UPDATE,
    WorkspacePermission.MEMBERS_READ,
    WorkspacePermission.MEMBERS_INVITE,
    WorkspacePermission.MEMBERS_UPDATE_ROLE,
    WorkspacePermission.MEMBERS_REMOVE,
    WorkspacePermission.CONTENT_READ,
    WorkspacePermission.CONTENT_WRITE,
  ]),
  EDITOR: new Set([
    WorkspacePermission.WORKSPACE_READ,
    WorkspacePermission.MEMBERS_READ,
    WorkspacePermission.CONTENT_READ,
    WorkspacePermission.CONTENT_WRITE,
  ]),
  VIEWER: new Set([
    WorkspacePermission.WORKSPACE_READ,
    WorkspacePermission.MEMBERS_READ,
    WorkspacePermission.CONTENT_READ,
  ]),
};

export function hasPermissions(
  role: WorkspaceRole,
  required: WorkspacePermission[],
): boolean {
  const granted = ROLE_PERMISSIONS[role];
  return required.every((permission) => granted.has(permission));
}

export function canInviteRole(
  actorRole: WorkspaceRole,
  targetRole: WorkspaceRole,
): boolean {
  if (targetRole === WorkspaceRole.OWNER) {
    return false;
  }
  if (actorRole === WorkspaceRole.OWNER) {
    return true;
  }
  if (actorRole === WorkspaceRole.ADMIN) {
    return targetRole === WorkspaceRole.EDITOR || targetRole === WorkspaceRole.VIEWER;
  }
  return false;
}

export function canChangeMemberRole(
  actorRole: WorkspaceRole,
  currentTargetRole: WorkspaceRole,
  newTargetRole: WorkspaceRole,
): boolean {
  if (newTargetRole === WorkspaceRole.OWNER || currentTargetRole === WorkspaceRole.OWNER) {
    return false;
  }
  if (actorRole === WorkspaceRole.OWNER) {
    return true;
  }
  if (actorRole === WorkspaceRole.ADMIN) {
    const allowedTarget =
      currentTargetRole === WorkspaceRole.EDITOR ||
      currentTargetRole === WorkspaceRole.VIEWER;
    const allowedNew =
      newTargetRole === WorkspaceRole.EDITOR || newTargetRole === WorkspaceRole.VIEWER;
    return allowedTarget && allowedNew;
  }
  return false;
}

export function canRemoveMember(
  actorRole: WorkspaceRole,
  actorUserId: string,
  targetRole: WorkspaceRole,
  targetUserId: string,
): boolean {
  // Never remove the workspace owner (enforces last-owner protection).
  if (targetRole === WorkspaceRole.OWNER) {
    return false;
  }
  // Any non-owner member may leave a workspace voluntarily.
  if (actorUserId === targetUserId) {
    return true;
  }
  if (actorRole === WorkspaceRole.OWNER) {
    return true;
  }
  if (actorRole === WorkspaceRole.ADMIN) {
    return targetRole === WorkspaceRole.EDITOR || targetRole === WorkspaceRole.VIEWER;
  }
  return false;
}
