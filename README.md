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
- Every change also gets the next number in the feed of each member of the note. Taking those numbers locks the members' user rows until the transaction commits, so numbers become visible in order and a device never skips one.
- A device keeps the last number it has seen and asks for what came after it. Sending the same update twice does no harm.
- After every 200 updates a note's history is folded into one.
- Deleting wins over editing. The updates are removed and a marker stays, so other devices drop their copy.
- Folders and tags are private. Each person's are one more document, stored as the note that has their user id. Nobody else can write to that id, and it cannot be shared or deleted.

## History

Next to the updates that devices sync, a note keeps its edits: what was written in one go, by whom and when, as one Yjs update each. Applying them in order gives every earlier version, and what each one added and removed.

- Changes join the last edit until the same person pauses for 5 minutes. Someone else starts a new one, unless they write within a minute of each other.
- Restoring happens on a device, as a normal change. The app closes the last edit first, so what was there before stays a version of its own.
- After 100 edits the two oldest are joined, so a note's history cannot grow without end.
- Viewers cannot see it, because it includes text that was deleted. Deleting a note deletes its history.

## Sharing

- A note has one owner, and any number of editors and viewers up to 50 people in all. Viewers see changes and cursors but their edits are refused.
- The owner can turn on one link per role. Anyone who is logged in can join through it. Turning a link off and on again makes a new one.
- What the owner decides beats older links. Someone who was removed, or turned from editor into viewer, cannot undo that with a link from before.
- Joining, leaving and role changes go through the same feed as edits, so devices that were offline learn about them when they sync.
- When the owner deletes a note it is gone for everyone. When someone else does, only they leave it.

## Live

Devices keep a WebSocket open on `/live`. Writing still goes through `/sync/push`, so everything others see is already stored.

- After a push commits, the update goes out to all devices of everyone in the note, with its version number. A device that finds a gap in the numbers syncs.
- Devices with the same note open join its room and share cursors there. Cursors are only passed on, never stored. The server fills in who they belong to.
- The access token travels in the first message, never in the address. The socket closes when the token runs out and the device returns with a new one.
- With `REDIS_URL` set, messages reach devices connected to other instances of the server. Without it one instance works on its own.

| Device sends | Server sends |
| --- | --- |
| `auth` with `token` | `ready` |
| `join`, `leave` with `note` | `joined`, `left` with `note` and `peer` |
| `cursor` with `note` and `cursor` | `cursor` with `note`, `peer` and `cursor` |
| | `change` with `note` and `update` |
| | `access` with `note` when its members changed or it was deleted |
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
| GET | `/notes/:id/sharing` | Members, and links for the owner |
| PUT, DELETE | `/notes/:id/links/:role` | Turn a link on or off |
| PATCH, DELETE | `/notes/:id/members/:userId` | Change a role, or remove someone |
| GET | `/notes/:id/history` | Every edit so far, for people who can write |
| POST | `/notes/:id/history/close` | Start a new edit with the next change |
| POST | `/invites/preview` | Whose note a link leads to |
| POST | `/invites/accept` | Join the note |
| GET | `/health` | Checks the database connection |

Everything under `/sync`, `/notes`, `/invites` and `/auth/me` needs `Authorization: Bearer <access token>`.

## Deploying

`docker-compose.prod.yml` runs the API with PostgreSQL and Redis. The API listens on `127.0.0.1:3010` for a reverse proxy in front, and runs the migrations before it starts.

It reads these from `.env`:

| | |
| --- | --- |
| `POSTGRES_PASSWORD`, `JWT_SECRET` | Random, for example from `openssl rand -hex 32` |
| `FRONTEND_URL` | Where the app is served, without a slash at the end |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` | Optional, for Google sign-in |

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

With Caddy, `reverse_proxy 127.0.0.1:3010` is all the site needs, WebSocket included.
