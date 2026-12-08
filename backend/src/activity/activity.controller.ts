import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequireWorkspacePermissions } from '../workspaces/decorators/workspace-permissions.decorator';
import { WorkspaceMemberGuard } from '../workspaces/guards/workspace-member.guard';
import { WorkspacePermissionsGuard } from '../workspaces/guards/workspace-permissions.guard';
import { WorkspacePermission } from '../workspaces/permissions';
import { ActivityService } from './activity.service';

@ApiTags('Activity')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, WorkspaceMemberGuard, WorkspacePermissionsGuard)
@Controller('workspaces/:workspaceId/activity')
export class ActivityController {
  constructor(private readonly activityService: ActivityService) {}

  @Get()
  @RequireWorkspacePermissions(WorkspacePermission.WORKSPACE_READ)
  @ApiOperation({ summary: 'List paginated workspace activity history' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  list(
    @Param('workspaceId') workspaceId: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string,
  ) {
    return this.activityService.listWorkspaceActivity(workspaceId, limit ?? 25, cursor);
  }
}
