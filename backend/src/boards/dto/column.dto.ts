import { ApiProperty } from '@nestjs/swagger';
import { ArrayMinSize, IsArray, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateColumnDto {
  @ApiProperty({ example: 'Blocked' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;
}

export class UpdateColumnDto {
  @ApiProperty({ example: 'Ready for QA' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;
}

export class ReorderColumnsDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  columnIds: string[];
}
