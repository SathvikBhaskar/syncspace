import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WORKSPACE_PERMISSIONS_KEY } from '../decorators/workspace-permissions.decorator';
import { hasPermissions, type WorkspacePermission } from '../permissions';
import type { RequestWithWorkspace } from './workspace-member.guard';

@Injectable()
export class WorkspacePermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<WorkspacePermission[] | undefined>(
      WORKSPACE_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!required || required.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithWorkspace>();
    const membership = request.workspaceMembership;

    if (!membership) {
      throw new ForbiddenException('Workspace membership context is missing');
    }

    if (!hasPermissions(membership.role, required)) {
      throw new ForbiddenException('Insufficient permissions for this workspace action');
    }

    return true;
  }
}
