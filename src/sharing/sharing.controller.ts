import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, UserId } from '../auth/auth.guard';
import {
  InviteDto,
  LinkParams,
  MemberParams,
  NoteParams,
  RoleDto,
} from './sharing.dto';
import { SharingService } from './sharing.service';

@Controller()
@UseGuards(AuthGuard)
export class SharingController {
  constructor(private readonly sharing: SharingService) {}

  @Get('notes/:id/sharing')
  overview(@Param() { id }: NoteParams, @UserId() userId: string) {
    return this.sharing.overview(id, userId);
  }

  @Put('notes/:id/links/:role')
  turnOnLink(@Param() { id, role }: LinkParams, @UserId() userId: string) {
    return this.sharing.turnOnLink(id, userId, role);
  }

  @Delete('notes/:id/links/:role')
  @HttpCode(204)
  turnOffLink(@Param() { id, role }: LinkParams, @UserId() userId: string) {
    return this.sharing.turnOffLink(id, userId, role);
  }

  @Patch('notes/:id/members/:userId')
  @HttpCode(204)
  setRole(
    @Param() { id, userId: memberId }: MemberParams,
    @Body() { role }: RoleDto,
    @UserId() userId: string,
  ) {
    return this.sharing.setRole(id, userId, memberId, role);
  }

  @Delete('notes/:id/members/:userId')
  @HttpCode(204)
  remove(
    @Param() { id, userId: memberId }: MemberParams,
    @UserId() userId: string,
  ) {
    return this.sharing.remove(id, userId, memberId);
  }

  // The token goes in the body, so it stays out of server logs.
  @Post('invites/preview')
  @HttpCode(200)
  preview(@Body() { token }: InviteDto, @UserId() userId: string) {
    return this.sharing.preview(token, userId);
  }

  @Post('invites/accept')
  @HttpCode(200)
  accept(@Body() { token }: InviteDto, @UserId() userId: string) {
    return this.sharing.accept(token, userId);
  }
}
