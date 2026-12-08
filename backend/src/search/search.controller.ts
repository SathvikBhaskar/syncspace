import {
  Controller,
  Get,
  Param,
  ParseBoolPipe,
  ParseIntPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequireWorkspacePermissions } from '../workspaces/decorators/workspace-permissions.decorator';
import { WorkspaceMemberGuard } from '../workspaces/guards/workspace-member.guard';
import { WorkspacePermissionsGuard } from '../workspaces/guards/workspace-permissions.guard';
import { WorkspacePermission } from '../workspaces/permissions';
import { SearchService, type SearchEntityFilter } from './search.service';

@ApiTags('Search')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, WorkspaceMemberGuard, WorkspacePermissionsGuard)
@Controller('workspaces/:workspaceId/search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  @RequireWorkspacePermissions(WorkspacePermission.WORKSPACE_READ)
  @ApiOperation({
    summary: 'Search workspace documents, boards, and tasks via PostgreSQL FTS + trigram matching',
  })
  @ApiQuery({ name: 'q', required: true, type: String })
  @ApiQuery({ name: 'type', required: false, enum: ['all', 'document', 'board', 'task'] })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  @ApiQuery({ name: 'includeArchived', required: false, type: Boolean })
  search(
    @Param('workspaceId') workspaceId: string,
    @Query('q') q = '',
    @Query('type') type?: SearchEntityFilter,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @Query('offset', new ParseIntPipe({ optional: true })) offset?: number,
    @Query('includeArchived', new ParseBoolPipe({ optional: true })) includeArchived?: boolean,
  ) {
    return this.searchService.searchWorkspace(workspaceId, q, {
      type,
      limit,
      offset,
      includeArchived,
    });
  }
}
