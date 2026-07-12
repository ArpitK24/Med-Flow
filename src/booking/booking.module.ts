import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '@/prisma/prisma.module';
import { BookingService } from './booking.service';
import { BookingController } from './booking.controller';
import { BookingSagaService } from './booking.saga';

@Module({
  imports: [
    PrismaModule,
    BullModule.registerQueue(
      { name: 'notification' },
      { name: 'audit' },
    ),
  ],
  controllers: [BookingController],
  providers: [BookingService, BookingSagaService],
  exports: [BookingService],
})
export class BookingModule {}