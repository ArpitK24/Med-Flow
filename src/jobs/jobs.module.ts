import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AuditProcessor } from './processors/audit.processor';
import { NotificationProcessor } from './processors/notification.processor';

@Module({
  imports: [
    BullModule.registerQueue(
      { name: 'audit' },
      { name: 'notification' },
    ),
  ],
  providers: [AuditProcessor, NotificationProcessor],
})
export class JobsModule {}