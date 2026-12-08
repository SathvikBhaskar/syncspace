import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class TransferOwnershipDto {
  @ApiProperty({ description: 'User ID of an existing workspace member to become OWNER' })
  @IsUUID()
  newOwnerUserId: string;
}
