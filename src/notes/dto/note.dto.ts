import { PartialType } from '@nestjs/mapped-types';
import { IsString, Length, MaxLength } from 'class-validator';

export class CreateNoteDto {
  @IsString()
  @Length(1, 200)
  title: string;

  @IsString()
  @MaxLength(100_000)
  content: string;
}

export class UpdateNoteDto extends PartialType(CreateNoteDto) {}
