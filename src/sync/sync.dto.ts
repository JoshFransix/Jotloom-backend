import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBase64,
  IsDateString,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const MAX_NOTES = 50;
export const MAX_PAGE = 500;
const MAX_UPDATE_BYTES = 2 * 1024 * 1024;

export class PushedNote {
  @IsUUID()
  id: string;

  @IsDateString()
  created_at: string;

  /** Yjs update. Missing when the note was deleted. */
  @IsOptional()
  @IsBase64()
  @MaxLength(Math.ceil(MAX_UPDATE_BYTES / 3) * 4)
  update?: string;

  @IsOptional()
  @Equals(true)
  deleted?: true;
}

export class PushDto {
  @IsArray()
  @ArrayMaxSize(MAX_NOTES)
  @ValidateNested({ each: true })
  @Type(() => PushedNote)
  notes: PushedNote[];
}

export class ChangesQuery {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  since = 0;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  limit = MAX_PAGE;
}

export class WantedNote {
  @IsUUID()
  id: string;

  /** The last version the device has. */
  @IsInt()
  @Min(0)
  after: number;
}

export class PullDto {
  @IsArray()
  @ArrayMaxSize(MAX_NOTES)
  @ValidateNested({ each: true })
  @Type(() => WantedNote)
  notes: WantedNote[];
}
