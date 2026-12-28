import { Module } from '@nestjs/common';
import { HistoryModule } from '../history/history.module';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';

@Module({
  imports: [HistoryModule],
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}
