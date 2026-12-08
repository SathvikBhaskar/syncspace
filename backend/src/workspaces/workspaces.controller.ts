import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequireWorkspacePermissions } from './decorators/workspace-permissions.decorator';
import { CreateWorkspaceDto } from './dto/create-workspace.dto';
import { TransferOwnershipDto } from './dto/transfer-ownership.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto';
import { WorkspaceMemberGuard, type RequestWithWorkspace } from './guards/workspace-member.guard';
import { WorkspacePermissionsGuard } from './guards/workspace-permissions.guard';
import { WorkspacePermission } from './permissions';
import { WorkspacesService } from './workspaces.service';

@ApiTags('Workspaces')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new workspace (creator becomes OWNER atomically)' })
  @ApiResponse({ status: 201, description: 'Workspace created' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWorkspaceDto,
  ) {
    return this.workspacesService.create(user.id, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List workspaces the authenticated user belongs to' })
  @ApiResponse({ status: 200, description: 'List of user workspaces' })
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.workspacesService.findAllForUser(user.id);
  }

  @Get(':workspaceId')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.WORKSPACE_READ)
  @ApiOperation({ summary: 'Get workspace details' })
  findOne(
    @Param('workspaceId') workspaceId: string,
    @Req() req: RequestWithWorkspace,
  ) {
    return this.workspacesService.findOne(
      workspaceId,
      req.workspaceMembership!.role,
    );
  }

  @Patch(':workspaceId')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.WORKSPACE_UPDATE)
  @ApiOperation({ summary: 'Update workspace name or description (OWNER or ADMIN)' })
  update(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: RequestWithWorkspace,
    @Body() dto: UpdateWorkspaceDto,
  ) {
    return this.workspacesService.update(
      workspaceId,
      user.id,
      req.workspaceMembership!.role,
      dto,
    );
  }

  @Delete(':workspaceId')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.WORKSPACE_DELETE)
  @ApiOperation({ summary: 'Delete an owned workspace (OWNER only)' })
  remove(@Param('workspaceId') workspaceId: string) {
    return this.workspacesService.remove(workspaceId);
  }

  @Get(':workspaceId/members')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.MEMBERS_READ)
  @ApiOperation({ summary: 'List members of the workspace' })
  listMembers(@Param('workspaceId') workspaceId: string) {
    return this.workspacesService.listMembers(workspaceId);
  }

  @Patch(':workspaceId/members/:memberId')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.MEMBERS_UPDATE_ROLE)
  @ApiOperation({ summary: 'Update a member role within permitted RBAC rules' })
  updateMemberRole(
    @Param('workspaceId') workspaceId: string,
    @Param('memberId', new ParseUUIDPipe()) memberId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: RequestWithWorkspace,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.workspacesService.updateMemberRole(
      workspaceId,
      memberId,
      user.id,
      req.workspaceMembership!.role,
      dto.role,
    );
  }

  @Delete(':workspaceId/members/:memberId')
  @UseGuards(WorkspaceMemberGuard)
  @ApiOperation({ summary: 'Remove a workspace member or leave the workspace' })
  removeMember(
    @Param('workspaceId') workspaceId: string,
    @Param('memberId', new ParseUUIDPipe()) memberId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: RequestWithWorkspace,
  ) {
    return this.workspacesService.removeMember(
      workspaceId,
      memberId,
      user.id,
      req.workspaceMembership!.role,
    );
  }

  @Post(':workspaceId/transfer-ownership')
  @HttpCode(HttpStatus.OK)
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.OWNERSHIP_TRANSFER)
  @ApiOperation({ summary: 'Transfer workspace ownership to another existing member (OWNER only)' })
  transferOwnership(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TransferOwnershipDto,
  ) {
    return this.workspacesService.transferOwnership(
      workspaceId,
      user.id,
      dto.newOwnerUserId,
    );
  }
}
