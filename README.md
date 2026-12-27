# JotLoom API

The backend for [JotLoom](https://github.com/JoshFransix/Jotloom), built with NestJS, TypeORM and PostgreSQL.

## Getting started

Needs Node 22.12 or later and a PostgreSQL database.

```bash
npm install
cp .env.example .env      # then fill it in
npm run migration:run
npm run start:dev
```

The app checks its environment when it starts and says what is missing.

## Tests

```bash
npm test                  # unit tests
npm run test:e2e          # the whole API against a real PostgreSQL
```

The end-to-end tests start their own temporary PostgreSQL, so there is nothing to set up.

## Database changes

The schema only changes through migrations. After editing an entity:

```bash
npm run migration:generate -- src/database/migrations/describe-the-change
npm run migration:run
```

A test fails when the entities and the migrations do not match.

## Sessions

- Access tokens last 15 minutes. The frontend keeps them in memory.
- The session token sits in an `HttpOnly`, `SameSite=Strict` cookie and changes on every refresh. Only its hash is stored.
- An old session token that comes back ends the session. The last one still works for a minute, in case the reply was lost on a bad connection.
- Passwords are hashed with Argon2id. Sign-in attempts are rate limited.
- Google sign-in uses the authorization code flow with PKCE and a state check. No token ever appears in an address.
- The frontend and the API have to share a parent domain, such as `app.example.com` and `api.example.com`, or browsers will not send the cookie.

## Sync

Notes are Yjs documents. The server checks and stores their updates, and the devices merge them.

- Every update gets the next version number of its note, under a lock on that note.
- Every change also gets the next number from its owner's counter. Taking that number locks the owner's row until the transaction commits, so numbers become visible in order and a device never skips one.
- A device keeps the last number it has seen and asks for what came after it. Sending the same update twice does no harm.
- After every 200 updates a note's history is folded into one.
- Deleting wins over editing. The updates are removed and a marker stays, so other devices drop their copy.

## Live

Devices keep a WebSocket open on `/live`. Writing still goes through `/sync/push`, so everything others see is already stored.

- After a push commits, the update goes out to the owner's other devices with its version number. A device that finds a gap in the numbers syncs.
- Devices with the same note open join its room and share cursors there. Cursors are only passed on, never stored. The server fills in who they belong to.
- The access token travels in the first message, never in the address. The socket closes when the token runs out and the device returns with a new one.
- With `REDIS_URL` set, messages reach devices connected to other instances of the server. Without it one instance works on its own.

| Device sends | Server sends |
| --- | --- |
| `auth` with `token` | `ready` |
| `join`, `leave` with `note` | `joined`, `left` with `note` and `peer` |
| `cursor` with `note` and `cursor` | `cursor` with `note`, `peer` and `cursor` |
| | `change` with `note` and `update` |
| | `resync` when something may have been missed |
| | `alive` every 25 seconds |

## Endpoints

| Method | Path | |
| --- | --- | --- |
| POST | `/auth/signup` | `email`, `password`, `full_name` |
| POST | `/auth/login` | `email`, `password` |
| POST | `/auth/refresh` | New access token, from the cookie |
| POST | `/auth/logout` | Ends the session |
| GET | `/auth/me` | The signed-in person |
| GET | `/auth/providers` | Which other sign-in options are set up |
| GET | `/auth/google` | Starts Google sign-in |
| POST | `/sync/push` | Send updates and deletions, up to 50 notes at a time |
| GET | `/sync/changes?since=` | Which notes changed after that number |
| POST | `/sync/pull` | The updates a device is missing |
| GET | `/health` | Checks the database connection |

Everything under `/sync`, and `/auth/me`, needs `Authorization: Bearer <access token>`.
