import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class AcceptInvitationDto {
  @ApiProperty({ description: 'Raw invitation token from shareable invite link' })
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  token: string;
}
