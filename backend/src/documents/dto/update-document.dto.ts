import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateDocumentDto {
  @ApiProperty({ example: 'Updated Architecture Overview' })
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  title: string;
}
