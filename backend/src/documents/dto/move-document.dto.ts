import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, ValidateIf } from 'class-validator';

export class MoveDocumentDto {
  @ApiPropertyOptional({
    description: 'Target parent document UUID in the same workspace, or null for root',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsUUID()
  parentId: string | null;
}
