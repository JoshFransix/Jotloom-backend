import { IsIn, IsString, IsUUID, MaxLength } from 'class-validator';
import {
  INVITED_ROLES,
  InvitedRole,
} from '../notes/entities/note-member.entity';

export class NoteParams {
  @IsUUID()
  id: string;
}

export class LinkParams extends NoteParams {
  @IsIn(INVITED_ROLES)
  role: InvitedRole;
}

export class MemberParams extends NoteParams {
  @IsUUID()
  userId: string;
}

export class RoleDto {
  @IsIn(INVITED_ROLES)
  role: InvitedRole;
}

export class InviteDto {
  @IsString()
  @MaxLength(32)
  token: string;
}
