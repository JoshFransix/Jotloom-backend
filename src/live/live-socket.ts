import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { RawData, WebSocket } from 'ws';
import { AccessTokenPayload } from '../auth/auth.service';
import { Bus, BusMessage } from '../bus/bus';
import { NotesService } from '../notes/notes.service';
import { UsersService } from '../users/users.service';
import { ClientMessage, parseMessage, Peer, RoomMessage } from './messages';

export const CloseCode = {
  goingAway: 1001,
  misbehaving: 1008,
  failed: 1011,
  /** The device should come back with a new access token. */
  loginNeeded: 4401,
} as const;

const LOGIN_MS = 5000;
const MESSAGES_PER_SECOND = 50;
const MAX_ROOMS = 20;
const MAX_UNSENT_BYTES = 4 * 1024 * 1024;

interface Services {
  jwt: JwtService;
  users: UsersService;
  bus: Bus;
  notes: NotesService;
}

/** One connected tab. */
export class LiveSocket {
  private readonly logger = new Logger(LiveSocket.name);
  private readonly rooms = new Map<string, () => void>();
  private readonly closed: Promise<void>;
  private peer?: Peer;
  private stopListening?: () => void;
  private loginTimer: NodeJS.Timeout;
  private queue = Promise.resolve();
  private isAlive = true;
  private second = 0;
  private received = 0;

  constructor(
    private readonly ws: WebSocket,
    private readonly services: Services,
  ) {
    this.loginTimer = this.closeAfter(LOGIN_MS);
    this.closed = new Promise((done) => {
      ws.on('close', () => {
        // After whatever is still being handled, so nothing is left behind.
        this.queue = this.queue.then(() => this.cleanUp()).then(done);
      });
    });
    ws.on('error', () => ws.terminate());
    ws.on('pong', () => (this.isAlive = true));
    ws.on('message', (data) => this.receive(data));
  }

  checkAlive() {
    if (!this.isAlive) return this.ws.terminate();
    this.isAlive = false;
    this.ws.ping();
    // Browsers hide pings from the page, so it gets one it can see.
    this.send({ type: 'alive' });
  }

  goAway() {
    this.ws.close(CloseCode.goingAway);
    return this.closed;
  }

  terminate() {
    this.ws.terminate();
  }

  private receive(data: RawData) {
    const second = Math.floor(Date.now() / 1000);
    if (second !== this.second) {
      this.second = second;
      this.received = 0;
    }
    const message = parseMessage((data as Buffer).toString());
    if (++this.received > MESSAGES_PER_SECOND || !message) {
      return this.ws.close(CloseCode.misbehaving);
    }
    this.inTurn(() => this.handle(message));
  }

  private inTurn(task: () => Promise<void> | void) {
    this.queue = this.queue.then(task).catch((error: Error) => {
      this.logger.error(error.message, error.stack);
      this.ws.close(CloseCode.failed);
    });
  }

  private async handle(message: ClientMessage) {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    if (message.type === 'auth') return this.logIn(message.token);
    if (!this.peer) return this.ws.close(CloseCode.loginNeeded);

    if (message.type === 'join') return this.join(message.note, this.peer);
    if (!this.rooms.has(message.note)) return;
    if (message.type === 'leave') return this.leave(message.note);
    this.tell('cursor', message.note, message.cursor);
  }

  private async logIn(token: string) {
    if (this.peer) return;
    const payload = await this.services.jwt
      .verifyAsync<AccessTokenPayload & { exp: number }>(token)
      .catch(() => null);
    const user = payload && (await this.services.users.findById(payload.sub));
    if (!user) return this.ws.close(CloseCode.loginNeeded);

    clearTimeout(this.loginTimer);
    this.loginTimer = this.closeAfter(payload.exp * 1000 - Date.now());
    this.peer = { id: randomUUID(), user_id: user.id, name: user.fullName };
    this.stopListening = await this.services.bus.subscribe(
      `user:${user.id}`,
      (message) => {
        if (message.type === 'access') {
          this.inTurn(() => this.checkRoom(message.note as string));
        }
        this.send(message);
      },
    );
    this.send({ type: 'ready' });
  }

  private async join(note: string, peer: Peer) {
    if (this.rooms.has(note) || this.rooms.size >= MAX_ROOMS) return;
    if (!(await this.canOpen(note, peer))) return;
    this.rooms.set(
      note,
      await this.services.bus.subscribe(`note:${note}`, this.forward),
    );
    this.tell('joined', note);
  }

  private async canOpen(note: string, { user_id }: Peer) {
    return (await this.services.notes.roleOf(note, user_id)) !== null;
  }

  /** Whoever was removed stops hearing about the note at once. */
  private async checkRoom(note: string) {
    if (!this.rooms.has(note) || !this.peer) return;
    if (!(await this.canOpen(note, this.peer))) this.leave(note);
  }

  private leave(note: string) {
    this.rooms.get(note)?.();
    this.rooms.delete(note);
    this.tell('left', note);
  }

  private tell(
    type: RoomMessage['type'],
    note: string,
    cursor?: object | null,
  ) {
    const message: RoomMessage = { type, note, peer: this.peer!, cursor };
    this.services.bus.publish(`note:${note}`, message);
  }

  private readonly forward = (message: BusMessage) => {
    const { peer } = message as Partial<RoomMessage>;
    if (!peer || peer.id !== this.peer?.id) this.send(message);
  };

  private send(message: BusMessage) {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    // Too slow to keep up. It catches up by syncing when it reconnects.
    if (this.ws.bufferedAmount > MAX_UNSENT_BYTES) return this.ws.terminate();
    this.ws.send(JSON.stringify(message));
  }

  private closeAfter(delay: number) {
    return setTimeout(() => this.ws.close(CloseCode.loginNeeded), delay);
  }

  private cleanUp() {
    clearTimeout(this.loginTimer);
    this.stopListening?.();
    for (const note of [...this.rooms.keys()]) this.leave(note);
  }
}
