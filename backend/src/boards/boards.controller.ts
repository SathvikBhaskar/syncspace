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
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequireWorkspacePermissions } from '../workspaces/decorators/workspace-permissions.decorator';
import { WorkspaceMemberGuard } from '../workspaces/guards/workspace-member.guard';
import { WorkspacePermissionsGuard } from '../workspaces/guards/workspace-permissions.guard';
import { WorkspacePermission } from '../workspaces/permissions';
import { BoardsService } from './boards.service';
import { CreateColumnDto, ReorderColumnsDto, UpdateColumnDto } from './dto/column.dto';
import { CreateBoardDto } from './dto/create-board.dto';
import { CreateTaskDto, MoveTaskDto, UpdateTaskDto } from './dto/task.dto';
import { UpdateBoardDto } from './dto/update-board.dto';

@ApiTags('Boards & Tasks')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class BoardsController {
  constructor(private readonly boardsService: BoardsService) {}

  @Post('workspaces/:workspaceId/boards')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.CONTENT_WRITE)
  @ApiOperation({ summary: 'Create a Kanban board with default or custom columns' })
  createBoard(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateBoardDto,
  ) {
    return this.boardsService.createBoard(workspaceId, user.id, dto);
  }

  @Get('workspaces/:workspaceId/boards')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.WORKSPACE_READ)
  @ApiOperation({ summary: 'List workspace Kanban boards' })
  @ApiQuery({ name: 'includeArchived', required: false, type: Boolean })
  listBoards(
    @Param('workspaceId') workspaceId: string,
    @Query('includeArchived', new ParseBoolPipe({ optional: true })) includeArchived?: boolean,
  ) {
    return this.boardsService.listBoards(workspaceId, includeArchived ?? false);
  }

  @Get('workspaces/:workspaceId/tasks/mine')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.WORKSPACE_READ)
  @ApiOperation({ summary: 'List tasks assigned to the current user in this workspace' })
  getMyTasks(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.boardsService.getMyTasks(workspaceId, user.id);
  }

  @Get('workspaces/:workspaceId/dashboard')
  @UseGuards(WorkspaceMemberGuard, WorkspacePermissionsGuard)
  @RequireWorkspacePermissions(WorkspacePermission.WORKSPACE_READ)
  @ApiOperation({ summary: 'Get workspace overview dashboard summary metrics & feeds' })
  getDashboard(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.boardsService.getWorkspaceDashboard(workspaceId, user.id);
  }

  @Get('boards/:boardId')
  @ApiOperation({ summary: 'Get board details with ordered columns and tasks' })
  getBoard(
    @Param('boardId', new ParseUUIDPipe()) boardId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.boardsService.getBoardDetail(boardId, user.id);
  }

  @Patch('boards/:boardId')
  @ApiOperation({ summary: 'Update board name or description' })
  updateBoard(
    @Param('boardId', new ParseUUIDPipe()) boardId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateBoardDto,
  ) {
    return this.boardsService.updateBoard(boardId, user.id, dto);
  }

  @Post('boards/:boardId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive a board' })
  archiveBoard(
    @Param('boardId', new ParseUUIDPipe()) boardId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.boardsService.archiveBoard(boardId, user.id, true);
  }

  @Post('boards/:boardId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore an archived board' })
  restoreBoard(
    @Param('boardId', new ParseUUIDPipe()) boardId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.boardsService.archiveBoard(boardId, user.id, false);
  }

  @Delete('boards/:boardId')
  @ApiOperation({ summary: 'Permanently delete a board (OWNER or ADMIN)' })
  deleteBoard(
    @Param('boardId', new ParseUUIDPipe()) boardId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.boardsService.deleteBoard(boardId, user.id);
  }

  @Post('boards/:boardId/columns')
  @ApiOperation({ summary: 'Create a board column' })
  createColumn(
    @Param('boardId', new ParseUUIDPipe()) boardId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateColumnDto,
  ) {
    return this.boardsService.createColumn(boardId, user.id, dto);
  }

  @Patch('boards/:boardId/columns/:columnId')
  @ApiOperation({ summary: 'Rename a board column' })
  updateColumn(
    @Param('boardId', new ParseUUIDPipe()) boardId: string,
    @Param('columnId', new ParseUUIDPipe()) columnId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateColumnDto,
  ) {
    return this.boardsService.updateColumn(boardId, columnId, user.id, dto);
  }

  @Post('boards/:boardId/columns/reorder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reorder board columns transactionally' })
  reorderColumns(
    @Param('boardId', new ParseUUIDPipe()) boardId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReorderColumnsDto,
  ) {
    return this.boardsService.reorderColumns(boardId, user.id, dto);
  }

  @Delete('boards/:boardId/columns/:columnId')
  @ApiOperation({ summary: 'Delete a board column (requires moveToColumnId if non-empty)' })
  @ApiQuery({ name: 'moveToColumnId', required: false, type: String })
  deleteColumn(
    @Param('boardId', new ParseUUIDPipe()) boardId: string,
    @Param('columnId', new ParseUUIDPipe()) columnId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('moveToColumnId', new ParseUUIDPipe({ optional: true })) moveToColumnId?: string,
  ) {
    return this.boardsService.deleteColumn(boardId, columnId, user.id, moveToColumnId);
  }

  @Post('boards/:boardId/tasks')
  @ApiOperation({ summary: 'Create a task inside a board column' })
  createTask(
    @Param('boardId', new ParseUUIDPipe()) boardId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTaskDto,
  ) {
    return this.boardsService.createTask(boardId, user, dto);
  }

  @Patch('tasks/:taskId')
  @ApiOperation({ summary: 'Update task properties, assignment, priority, or completion state' })
  updateTask(
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateTaskDto,
  ) {
    return this.boardsService.updateTask(taskId, user, dto);
  }

  @Post('tasks/:taskId/move')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move/reorder a task transactionally with concurrency protection' })
  moveTask(
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MoveTaskDto,
  ) {
    return this.boardsService.moveTask(taskId, user.id, dto);
  }

  @Post('tasks/:taskId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive a task' })
  archiveTask(
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.boardsService.archiveTask(taskId, user.id, true);
  }

  @Post('tasks/:taskId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore an archived task' })
  restoreTask(
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.boardsService.archiveTask(taskId, user.id, false);
  }

  @Delete('tasks/:taskId')
  @ApiOperation({ summary: 'Permanently delete a task' })
  deleteTask(
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.boardsService.deleteTask(taskId, user.id);
  }
}
