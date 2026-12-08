import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { WorkspaceMemberGuard } from './guards/workspace-member.guard';
import { WorkspacePermissionsGuard } from './guards/workspace-permissions.guard';
import { WorkspacesController } from './workspaces.controller';
import { WorkspacesService } from './workspaces.service';

@Module({
  imports: [AuthModule],
  controllers: [WorkspacesController],
  providers: [WorkspacesService, WorkspaceMemberGuard, WorkspacePermissionsGuard],
  exports: [WorkspacesService, WorkspaceMemberGuard, WorkspacePermissionsGuard],
})
export class WorkspacesModule {}
