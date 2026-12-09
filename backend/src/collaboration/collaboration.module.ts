import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CollaborationAuthService } from './collaboration-auth.service';
import { CollaborationGateway } from './collaboration.gateway';
import { CollaborationProfiler } from './collaboration-profiler';
import { DocumentPersistenceService } from './document-persistence.service';
import { DocumentRoomManager } from './document-room.manager';
import { PresenceService } from './presence.service';

@Module({
  imports: [AuthModule],
  providers: [
    CollaborationProfiler,
    CollaborationAuthService,
    DocumentPersistenceService,
    DocumentRoomManager,
    PresenceService,
    CollaborationGateway,
  ],
  exports: [
    CollaborationProfiler,
    DocumentPersistenceService,
    DocumentRoomManager,
    PresenceService,
    CollaborationGateway,
  ],
})
export class CollaborationModule {}
