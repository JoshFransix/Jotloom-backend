import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, UserId } from '../auth/auth.guard';
import { CreateNoteDto, UpdateNoteDto } from './dto/note.dto';
import { NotesService } from './notes.service';

@Controller('notes')
@UseGuards(AuthGuard)
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Post()
  create(@Body() note: CreateNoteDto, @UserId() userId: string) {
    return this.notes.create(note, userId);
  }

  @Get()
  findAll(@UserId() userId: string) {
    return this.notes.findAll(userId);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string, @UserId() userId: string) {
    return this.notes.findOne(id, userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() changes: UpdateNoteDto,
    @UserId() userId: string,
  ) {
    return this.notes.update(id, changes, userId);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @UserId() userId: string) {
    return this.notes.remove(id, userId);
  }
}
