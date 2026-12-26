import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateNoteDto, UpdateNoteDto } from './dto/note.dto';
import { Note } from './entities/note.entity';

@Injectable()
export class NotesService {
  constructor(
    @InjectRepository(Note) private readonly notes: Repository<Note>,
  ) {}

  create(note: CreateNoteDto, userId: string): Promise<Note> {
    return this.notes.save({ ...note, userId });
  }

  findAll(userId: string): Promise<Note[]> {
    return this.notes.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
  }

  /** Somebody else's note looks the same as one that does not exist. */
  async findOne(id: string, userId: string): Promise<Note> {
    const note = await this.notes.findOneBy({ id, userId });
    if (!note) throw new NotFoundException('Note not found');
    return note;
  }

  async update(
    id: string,
    changes: UpdateNoteDto,
    userId: string,
  ): Promise<Note> {
    const note = await this.findOne(id, userId);
    return this.notes.save(this.notes.merge(note, changes));
  }

  async remove(id: string, userId: string): Promise<void> {
    const { affected } = await this.notes.delete({ id, userId });
    if (!affected) throw new NotFoundException('Note not found');
  }
}
