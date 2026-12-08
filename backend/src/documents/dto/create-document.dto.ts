import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateDocumentDto {
  @ApiProperty({ example: 'Architecture Overview' })
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  title: string;

  @ApiPropertyOptional({ description: 'Optional parent document UUID in the same workspace' })
  @IsOptional()
  @IsUUID()
  parentId?: string;
}
