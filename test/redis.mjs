import { createServer } from 'net';

/**
 * Speaks just enough of the Redis protocol for publish and subscribe, so the
 * tests need no Redis. Set REDIS_URL to run them against a real one.
 */
export function startRedis() {
  const topics = new Map();
  const bulk = (text) => `$${Buffer.byteLength(text)}\r\n${text}\r\n`;

  const handle = (socket, [name, ...args]) => {
    switch (name.toUpperCase()) {
      case 'SUBSCRIBE':
        for (const topic of args) {
          if (!topics.has(topic)) topics.set(topic, new Set());
          topics.get(topic).add(socket);
          socket.write(`*3\r\n${bulk('subscribe')}${bulk(topic)}:1\r\n`);
        }
        break;
      case 'UNSUBSCRIBE':
        for (const topic of args) {
          topics.get(topic)?.delete(socket);
          socket.write(`*3\r\n${bulk('unsubscribe')}${bulk(topic)}:0\r\n`);
        }
        break;
      case 'PUBLISH': {
        const [topic, message] = args;
        const listeners = topics.get(topic) ?? new Set();
        for (const listener of listeners) {
          listener.write(
            `*3\r\n${bulk('message')}${bulk(topic)}${bulk(message)}`,
          );
        }
        socket.write(`:${listeners.size}\r\n`);
        break;
      }
      case 'INFO':
        socket.write(bulk('loading:0'));
        break;
      default:
        socket.write('+OK\r\n');
    }
  };

  const server = createServer((socket) => {
    let received = '';
    socket.setEncoding('latin1');
    socket.on('error', () => {});
    socket.on('close', () => topics.forEach((group) => group.delete(socket)));
    socket.on('data', (data) => {
      received += data;
      for (;;) {
        const command = readCommand(received);
        if (!command) return;
        received = received.slice(command.length);
        handle(socket, command.words);
      }
    });
  });
  server.unref();
  return new Promise((done) => server.listen(0, () => done(server)));
}

/** A command is `*count`, then each word as `$length` and the word itself. */
function readCommand(text) {
  let at = 0;
  const readNumber = () => {
    const end = text.indexOf('\r\n', at);
    if (end < 0) return null;
    const number = Number(text.slice(at + 1, end));
    at = end + 2;
    return number;
  };
  const count = readNumber();
  if (count === null) return null;
  const words = [];
  for (let i = 0; i < count; i++) {
    const length = readNumber();
    if (length === null || text.length < at + length + 2) return null;
    const word = Buffer.from(text.slice(at, at + length), 'latin1');
    words.push(word.toString('utf8'));
    at += length + 2;
  }
  return { words, length: at };
}
