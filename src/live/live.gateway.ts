import {
  BeforeApplicationShutdown,
  Injectable,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IncomingMessage, Server } from 'http';
import { Duplex } from 'stream';
import { WebSocketServer } from 'ws';
import { Bus } from '../bus/bus';
import { Env } from '../config/env';
import { NotesService } from '../notes/notes.service';
import { UsersService } from '../users/users.service';
import { LiveSocket } from './live-socket';

const HEARTBEAT_MS = 25_000;
const GOODBYE_MS = 1000;

/** Accepts WebSockets on /live, for hearing about changes and sharing cursors. */
@Injectable()
export class LiveGateway
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly server = new WebSocketServer({
    noServer: true,
    maxPayload: 16 * 1024,
  });
  private readonly sockets = new Set<LiveSocket>();
  private heartbeat?: NodeJS.Timeout;

  constructor(
    private readonly host: HttpAdapterHost,
    private readonly config: ConfigService<Env, true>,
    private readonly jwt: JwtService,
    private readonly users: UsersService,
    private readonly bus: Bus,
    private readonly notes: NotesService,
  ) {}

  onApplicationBootstrap() {
    this.http.on('upgrade', this.accept);
    this.heartbeat = setInterval(() => {
      for (const socket of this.sockets) socket.checkAlive();
    }, HEARTBEAT_MS);
  }

  /** Open sockets would keep the server from stopping. */
  async beforeApplicationShutdown() {
    clearInterval(this.heartbeat);
    this.http.off('upgrade', this.accept);
    const closed = Promise.all([...this.sockets].map((s) => s.goAway()));
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise((done) => {
      timer = setTimeout(done, GOODBYE_MS);
    });
    await Promise.race([closed, timeout]);
    clearTimeout(timer);
    for (const socket of this.sockets) socket.terminate();
  }

  private get http() {
    return this.host.httpAdapter.getHttpServer() as Server;
  }

  private readonly accept = (
    request: IncomingMessage,
    connection: Duplex,
    head: Buffer,
  ) => {
    const isOurs =
      request.url === '/live' &&
      request.headers.origin === this.config.get('FRONTEND_URL');
    if (!isOurs) {
      connection.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    this.server.handleUpgrade(request, connection, head, (ws) => {
      const socket = new LiveSocket(ws, {
        jwt: this.jwt,
        users: this.users,
        bus: this.bus,
        notes: this.notes,
      });
      this.sockets.add(socket);
      ws.on('close', () => this.sockets.delete(socket));
    });
  };
}
