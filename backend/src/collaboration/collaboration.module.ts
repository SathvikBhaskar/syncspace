import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CollaborationAuthService } from './collaboration-auth.service';
import { CollaborationGateway } from './collaboration.gateway';
import { DocumentPersistenceService } from './document-persistence.service';
import { DocumentRoomManager } from './document-room.manager';
import { PresenceService } from './presence.service';

@Module({
  imports: [AuthModule],
  providers: [
    CollaborationAuthService,
    DocumentPersistenceService,
    DocumentRoomManager,
    PresenceService,
    CollaborationGateway,
  ],
  exports: [
    DocumentPersistenceService,
    DocumentRoomManager,
    PresenceService,
    CollaborationGateway,
  ],
})
export class CollaborationModule {}
