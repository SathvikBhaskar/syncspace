import { WorkspaceRole } from '../generated/prisma/client';
import {
  canChangeMemberRole,
  canInviteRole,
  canRemoveMember,
  hasPermissions,
  WorkspacePermission,
} from './permissions';

describe('Workspace RBAC permission matrix', () => {
  it('grants full workspace delete and ownership transfer only to OWNER', () => {
    expect(hasPermissions(WorkspaceRole.OWNER, [WorkspacePermission.WORKSPACE_DELETE])).toBe(true);
    expect(hasPermissions(WorkspaceRole.OWNER, [WorkspacePermission.OWNERSHIP_TRANSFER])).toBe(true);

    expect(hasPermissions(WorkspaceRole.ADMIN, [WorkspacePermission.WORKSPACE_DELETE])).toBe(false);
    expect(hasPermissions(WorkspaceRole.ADMIN, [WorkspacePermission.OWNERSHIP_TRANSFER])).toBe(false);
    expect(hasPermissions(WorkspaceRole.EDITOR, [WorkspacePermission.WORKSPACE_UPDATE])).toBe(false);
    expect(hasPermissions(WorkspaceRole.VIEWER, [WorkspacePermission.CONTENT_WRITE])).toBe(false);
  });

  it('prevents inviting OWNER and prevents ADMIN from inviting ADMIN', () => {
    expect(canInviteRole(WorkspaceRole.OWNER, WorkspaceRole.OWNER)).toBe(false);
    expect(canInviteRole(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)).toBe(true);
    expect(canInviteRole(WorkspaceRole.OWNER, WorkspaceRole.EDITOR)).toBe(true);

    expect(canInviteRole(WorkspaceRole.ADMIN, WorkspaceRole.OWNER)).toBe(false);
    expect(canInviteRole(WorkspaceRole.ADMIN, WorkspaceRole.ADMIN)).toBe(false);
    expect(canInviteRole(WorkspaceRole.ADMIN, WorkspaceRole.EDITOR)).toBe(true);
    expect(canInviteRole(WorkspaceRole.ADMIN, WorkspaceRole.VIEWER)).toBe(true);

    expect(canInviteRole(WorkspaceRole.EDITOR, WorkspaceRole.VIEWER)).toBe(false);
  });

  it('prevents vertical escalation or modifying OWNER via role changes', () => {
    expect(
      canChangeMemberRole(WorkspaceRole.ADMIN, WorkspaceRole.EDITOR, WorkspaceRole.OWNER),
    ).toBe(false);
    expect(
      canChangeMemberRole(WorkspaceRole.ADMIN, WorkspaceRole.EDITOR, WorkspaceRole.ADMIN),
    ).toBe(false);
    expect(
      canChangeMemberRole(WorkspaceRole.ADMIN, WorkspaceRole.ADMIN, WorkspaceRole.VIEWER),
    ).toBe(false);
    expect(
      canChangeMemberRole(WorkspaceRole.OWNER, WorkspaceRole.OWNER, WorkspaceRole.ADMIN),
    ).toBe(false);
    expect(
      canChangeMemberRole(WorkspaceRole.OWNER, WorkspaceRole.EDITOR, WorkspaceRole.ADMIN),
    ).toBe(true);
    expect(
      canChangeMemberRole(WorkspaceRole.ADMIN, WorkspaceRole.VIEWER, WorkspaceRole.EDITOR),
    ).toBe(true);
  });

  it('enforces last-owner protection and self-leave rules on removal', () => {
    expect(canRemoveMember(WorkspaceRole.OWNER, 'u1', WorkspaceRole.OWNER, 'u1')).toBe(false);
    expect(canRemoveMember(WorkspaceRole.ADMIN, 'u2', WorkspaceRole.OWNER, 'u1')).toBe(false);
    expect(canRemoveMember(WorkspaceRole.OWNER, 'u1', WorkspaceRole.ADMIN, 'u2')).toBe(true);
    expect(canRemoveMember(WorkspaceRole.ADMIN, 'u2', WorkspaceRole.ADMIN, 'u3')).toBe(false);
    expect(canRemoveMember(WorkspaceRole.ADMIN, 'u2', WorkspaceRole.EDITOR, 'u3')).toBe(true);
    expect(canRemoveMember(WorkspaceRole.VIEWER, 'u4', WorkspaceRole.VIEWER, 'u4')).toBe(true);
    expect(canRemoveMember(WorkspaceRole.EDITOR, 'u3', WorkspaceRole.VIEWER, 'u4')).toBe(false);
  });
});
