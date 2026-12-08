import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseBoolPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CollaborationGateway } from '../collaboration/collaboration.gateway';
import { DocumentPersistenceService } from '../collaboration/document-persistence.service';
import { DocumentRoomManager } from '../collaboration/document-room.manager';
import { RequireWorkspacePermissions } from '../workspaces/decorators/workspace-permissions.decorator';
import { WorkspaceMemberGuard } from '../workspaces/guards/workspace-member.guard';
import { WorkspacePermissionsGuard } from '../workspaces/guards/workspace-permissions.guard';
import { WorkspacePermission } from '../workspaces/permissions';
import { DocumentsService } from './documents.service';
import { CreateDocumentDto } from './dto/create-document.dto';
import { CreateVersionDto } from './dto/create-version.dto';
import { MoveDocumentDto } from './dto/move-document.dto';
import { UpdateDocumentDto } from './dto/update-document.dto';

@ApiTags('Documents')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class DocumentsController {
  constructor(
    private readonly documentsService: DocumentsService,
    private readonly persistence: DocumentPersistenceService,
    private readonly roomManager: DocumentRoomManager,
    private readonly collabGateway: CollaborationGateway,
  ) {}

  @Post('workspaces/:workspaceId/documents')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.CONTENT_WRITE)
  @ApiOperation({ summary: 'Create a workspace document (optional parentId for nesting)' })
  @ApiResponse({ status: 201, description: 'Document created' })
  create(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateDocumentDto,
  ) {
    return this.documentsService.create(workspaceId, user.id, dto);
  }

  @Get('workspaces/:workspaceId/documents')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.CONTENT_READ)
  @ApiQuery({ name: 'includeArchived', required: false, type: Boolean })
  @ApiOperation({ summary: 'List documents in a workspace' })
  list(
    @Param('workspaceId') workspaceId: string,
    @Query('includeArchived', new ParseBoolPipe({ optional: true })) includeArchived?: boolean,
  ) {
    return this.documentsService.list(workspaceId, includeArchived ?? false);
  }

  @Get('workspaces/:workspaceId/documents/tree')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.CONTENT_READ)
  @ApiQuery({ name: 'includeArchived', required: false, type: Boolean })
  @ApiOperation({ summary: 'Get nested hierarchical document tree for a workspace' })
  getTree(
    @Param('workspaceId') workspaceId: string,
    @Query('includeArchived', new ParseBoolPipe({ optional: true })) includeArchived?: boolean,
  ) {
    return this.documentsService.getTree(workspaceId, includeArchived ?? false);
  }

  @Get('documents/:documentId')
  @ApiOperation({ summary: 'Get document metadata and current user workspace role' })
  getById(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documentsService.getById(documentId, user.id);
  }

  @Patch('documents/:documentId')
  @ApiOperation({ summary: 'Rename document metadata' })
  update(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateDocumentDto,
  ) {
    return this.documentsService.update(documentId, user.id, dto);
  }

  @Post('documents/:documentId/move')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move document to another parent in the same workspace or root' })
  move(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MoveDocumentDto,
  ) {
    return this.documentsService.move(documentId, user.id, dto.parentId ?? null);
  }

  @Post('documents/:documentId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive a document' })
  archive(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documentsService.archive(documentId, user.id);
  }

  @Post('documents/:documentId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore an archived document' })
  restore(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documentsService.restore(documentId, user.id);
  }

  @Delete('documents/:documentId')
  @ApiOperation({ summary: 'Permanently delete a document (OWNER or ADMIN only)' })
  remove(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documentsService.remove(documentId, user.id);
  }

  @Post('documents/:documentId/versions')
  @ApiOperation({ summary: 'Create a named or manual document version snapshot' })
  async createVersion(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateVersionDto,
  ) {
    await this.documentsService.authorizeDocumentAccess(
      documentId,
      user.id,
      WorkspacePermission.CONTENT_WRITE,
    );
    return this.roomManager.createVersionFromActiveOrDb(
      documentId,
      user.id,
      dto.label,
    );
  }

  @Get('documents/:documentId/versions')
  @ApiOperation({ summary: 'List document version snapshots' })
  async listVersions(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.documentsService.authorizeDocumentAccess(
      documentId,
      user.id,
      WorkspacePermission.CONTENT_READ,
    );
    return this.persistence.listVersions(documentId);
  }

  @Get('documents/:documentId/versions/:versionId')
  @ApiOperation({ summary: 'Preview a specific document version snapshot' })
  async getVersion(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.documentsService.authorizeDocumentAccess(
      documentId,
      user.id,
      WorkspacePermission.CONTENT_READ,
    );
    return this.persistence.getVersion(documentId, versionId);
  }

  @Post('documents/:documentId/versions/:versionId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Restore a document to a previous snapshot (increments generation and resyncs active collaborators)',
  })
  async restoreVersion(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.documentsService.authorizeDocumentAccess(
      documentId,
      user.id,
      WorkspacePermission.CONTENT_WRITE,
    );
    const restored = await this.roomManager.restoreVersion(
      documentId,
      versionId,
      user.id,
    );
    this.collabGateway.broadcastVersionRestored(documentId, restored);
    return {
      documentId,
      generation: restored.generation,
      restoredFromVersionNumber: restored.restoredFromVersionNumber,
    };
  }
}
