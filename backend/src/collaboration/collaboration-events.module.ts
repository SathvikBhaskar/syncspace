import { Global, Module } from '@nestjs/common';
import { CollaborationEventsService } from './collaboration-events.service';

@Global()
@Module({
  providers: [CollaborationEventsService],
  exports: [CollaborationEventsService],
})
export class CollaborationEventsModule {}
