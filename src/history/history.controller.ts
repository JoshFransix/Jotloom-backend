import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, UserId } from '../auth/auth.guard';
import { NoteParams } from '../sharing/sharing.dto';
import { HistoryService } from './history.service';

@Controller('notes/:id/history')
@UseGuards(AuthGuard)
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  @Get()
  list(@Param() { id }: NoteParams, @UserId() userId: string) {
    return this.history.list(id, userId);
  }

  @Post('close')
  @HttpCode(204)
  close(@Param() { id }: NoteParams, @UserId() userId: string) {
    return this.history.close(id, userId);
  }
}
