import { SetMetadata } from '@nestjs/common';
import type { WorkspacePermission } from '../permissions';

export const WORKSPACE_PERMISSIONS_KEY = 'workspace_permissions';

export const RequireWorkspacePermissions = (...permissions: WorkspacePermission[]) =>
  SetMetadata(WORKSPACE_PERMISSIONS_KEY, permissions);
