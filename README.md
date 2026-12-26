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
| GET, POST | `/notes` | List and create |
| GET, PATCH, DELETE | `/notes/:id` | One note |
| GET | `/health` | Checks the database connection |

Everything under `/notes`, and `/auth/me`, needs `Authorization: Bearer <access token>`.
