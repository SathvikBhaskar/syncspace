import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateVersionDto {
  @ApiPropertyOptional({ example: 'Before Q4 architecture review' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;
}
