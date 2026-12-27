import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthGuard, UserId } from '../auth/auth.guard';
import { ChangesQuery, PullDto, PushDto } from './sync.dto';
import { SyncService } from './sync.service';

/** Sends several times a second while people write together. */
@Throttle({ default: { ttl: 60_000, limit: 1500 } })
@Controller('sync')
@UseGuards(AuthGuard)
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Post('push')
  @HttpCode(200)
  async push(@Body() { notes }: PushDto, @UserId() userId: string) {
    return { results: await this.sync.push(notes, userId) };
  }

  @Get('changes')
  changes(@Query() query: ChangesQuery, @UserId() userId: string) {
    return this.sync.changes(query, userId);
  }

  @Post('pull')
  @HttpCode(200)
  pull(@Body() { notes }: PullDto, @UserId() userId: string) {
    return this.sync.pull(notes, userId);
  }
}
