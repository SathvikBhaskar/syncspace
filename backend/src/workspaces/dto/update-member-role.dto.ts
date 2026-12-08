import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { WorkspaceRole } from '../../generated/prisma/client';

export class UpdateMemberRoleDto {
  @ApiProperty({ enum: [WorkspaceRole.ADMIN, WorkspaceRole.EDITOR, WorkspaceRole.VIEWER] })
  @IsEnum(WorkspaceRole)
  role: WorkspaceRole;
}
