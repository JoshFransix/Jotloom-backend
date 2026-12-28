import { isUUID } from 'class-validator';

/** What devices may send. */
export type ClientMessage =
  | { type: 'auth'; token: string }
  | { type: 'join'; note: string }
  | { type: 'leave'; note: string }
  | { type: 'cursor'; note: string; cursor: object | null };

export interface Peer {
  id: string;
  user_id: string;
  name: string;
}

export type RoomMessage = {
  type: 'joined' | 'cursor' | 'left';
  note: string;
  peer: Peer;
  cursor?: object | null;
};

export function parseMessage(data: string): ClientMessage | null {
  let message: Record<string, unknown> | null;
  try {
    message = JSON.parse(data) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (typeof message !== 'object' || message === null) return null;

  const { type, token, note, cursor } = message;
  if (type === 'auth')
    return typeof token === 'string' ? { type, token } : null;
  if (typeof note !== 'string' || !isUUID(note)) return null;
  if (type === 'join' || type === 'leave') return { type, note };
  if (type === 'cursor' && typeof cursor === 'object') {
    return { type, note, cursor };
  }
  return null;
}
