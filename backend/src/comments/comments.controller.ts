import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CommentsService } from './comments.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';

@ApiTags('Comments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class CommentsController {
  constructor(private readonly commentsService: CommentsService) {}

  @Get('documents/:documentId/comments')
  @ApiOperation({ summary: 'List paginated threaded comments on a document' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  listForDocument(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string,
  ) {
    return this.commentsService.listForTarget({ documentId }, user.id, limit ?? 20, cursor);
  }

  @Post('documents/:documentId/comments')
  @ApiOperation({ summary: 'Create a comment or reply on a document' })
  createForDocument(
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCommentDto,
  ) {
    return this.commentsService.createForTarget({ documentId }, user, dto);
  }

  @Get('tasks/:taskId/comments')
  @ApiOperation({ summary: 'List paginated threaded comments on a task' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  listForTask(
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string,
  ) {
    return this.commentsService.listForTarget({ taskId }, user.id, limit ?? 20, cursor);
  }

  @Post('tasks/:taskId/comments')
  @ApiOperation({ summary: 'Create a comment or reply on a task' })
  createForTask(
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCommentDto,
  ) {
    return this.commentsService.createForTarget({ taskId }, user, dto);
  }

  @Patch('comments/:commentId')
  @ApiOperation({ summary: 'Edit an authored comment' })
  update(
    @Param('commentId', new ParseUUIDPipe()) commentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateCommentDto,
  ) {
    return this.commentsService.updateComment(commentId, user, dto);
  }

  @Delete('comments/:commentId')
  @ApiOperation({ summary: 'Delete a comment (author, OWNER, or ADMIN)' })
  remove(
    @Param('commentId', new ParseUUIDPipe()) commentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.commentsService.deleteComment(commentId, user.id);
  }

  @Post('comments/:commentId/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve a comment thread' })
  resolve(
    @Param('commentId', new ParseUUIDPipe()) commentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.commentsService.setResolved(commentId, user.id, true);
  }

  @Post('comments/:commentId/reopen')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reopen a resolved comment thread' })
  reopen(
    @Param('commentId', new ParseUUIDPipe()) commentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.commentsService.setResolved(commentId, user.id, false);
  }
}
