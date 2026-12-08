import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequireWorkspacePermissions } from '../workspaces/decorators/workspace-permissions.decorator';
import { WorkspaceMemberGuard, type RequestWithWorkspace } from '../workspaces/guards/workspace-member.guard';
import { WorkspacePermissionsGuard } from '../workspaces/guards/workspace-permissions.guard';
import { WorkspacePermission } from '../workspaces/permissions';
import { AcceptInvitationDto } from './dto/accept-invitation.dto';
import { CreateInvitationDto } from './dto/create-invitation.dto';
import { InvitationsService } from './invitations.service';

@ApiTags('Invitations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class InvitationsController {
  constructor(private readonly invitationsService: InvitationsService) {}

  @Post('workspaces/:workspaceId/invitations')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.MEMBERS_INVITE)
  @ApiOperation({ summary: 'Create a workspace invitation link for an email and role' })
  @ApiResponse({ status: 201, description: 'Invitation created with shareable token' })
  create(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: RequestWithWorkspace,
    @Body() dto: CreateInvitationDto,
  ) {
    return this.invitationsService.createInvitation(
      workspaceId,
      user.id,
      req.workspaceMembership!.role,
      dto,
    );
  }

  @Get('workspaces/:workspaceId/invitations')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.MEMBERS_INVITE)
  @ApiOperation({ summary: 'List pending invitations for a workspace' })
  listPending(@Param('workspaceId') workspaceId: string) {
    return this.invitationsService.listPending(workspaceId);
  }

  @Delete('workspaces/:workspaceId/invitations/:invitationId')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.MEMBERS_INVITE)
  @ApiOperation({ summary: 'Revoke a pending workspace invitation' })
  revoke(
    @Param('workspaceId') workspaceId: string,
    @Param('invitationId', new ParseUUIDPipe()) invitationId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.invitationsService.revokeInvitation(
      workspaceId,
      invitationId,
      user.id,
    );
  }

  @Post('invitations/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept a workspace invitation token' })
  @ApiResponse({ status: 200, description: 'Invitation accepted and membership created' })
  accept(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AcceptInvitationDto,
  ) {
    return this.invitationsService.acceptInvitation(dto.token, user);
  }
}
