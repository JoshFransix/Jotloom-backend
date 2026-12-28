import { Global, Module } from '@nestjs/common';
import { NotesService } from './notes.service';

@Global()
@Module({ providers: [NotesService], exports: [NotesService] })
export class NotesModule {}
