# JotLoom Backend API

NestJS backend for JotLoom note-taking application with Google OAuth authentication and PostgreSQL database.

## Features

- ✅ Email/Password Authentication
- ✅ Google OAuth 2.0 Integration
- ✅ JWT Token-based Authorization
- ✅ Notes CRUD Operations
- ✅ PostgreSQL Database with TypeORM
- ✅ User Management
- ✅ CORS enabled for frontend

## Prerequisites

Before you begin, ensure you have installed:
- Node.js (v18 or higher)
- PostgreSQL (v14 or higher)
- npm or yarn

## Installation

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Set up PostgreSQL Database:**
   
   Create a new PostgreSQL database:
   ```sql
   CREATE DATABASE jotloom;
   ```

3. **Configure Environment Variables:**

   Copy `.env.example` to `.env`:
   ```bash
   copy .env.example .env
   ```

   Update the `.env` file with your configuration:
   ```env
   DATABASE_HOST=localhost
   DATABASE_PORT=5432
   DATABASE_USER=postgres
   DATABASE_PASSWORD=your_password
   DATABASE_NAME=jotloom

   JWT_SECRET=your-super-secret-jwt-key-change-this
   JWT_EXPIRATION=7d

   GOOGLE_CLIENT_ID=your-google-client-id
   GOOGLE_CLIENT_SECRET=your-google-client-secret
   GOOGLE_CALLBACK_URL=http://localhost:3000/auth/google/callback

   FRONTEND_URL=http://localhost:9000

   PORT=3000
   ```

## Google OAuth Setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project or select an existing one
3. Enable the Google+ API
4. Go to "Credentials" → "Create Credentials" → "OAuth 2.0 Client ID"
5. Configure the OAuth consent screen
6. Add Authorized JavaScript origins:
   - `http://localhost:3000`
   - `http://localhost:9000`
7. Add Authorized redirect URIs:
   - `http://localhost:3000/auth/google/callback`
8. Copy the Client ID and Client Secret to your `.env` file

## Running the Application

### Development mode:
```bash
npm run start:dev
```

### Production mode:
```bash
npm run build
npm run start:prod
```

The API will be available at `http://localhost:3000`

## API Endpoints

### Authentication
- `POST /auth/signup` - Register new user
- `POST /auth/login` - Login with email/password
- `GET /auth/google` - Initiate Google OAuth flow
- `GET /auth/google/callback` - Google OAuth callback
- `GET /auth/me` - Get current user profile (protected)
- `POST /auth/logout` - Logout (protected)

### Notes
- `GET /notes` - Get all user notes (protected)
- `POST /notes` - Create new note (protected)
- `GET /notes/:id` - Get specific note (protected)
- `PATCH /notes/:id` - Update note (protected)
- `DELETE /notes/:id` - Delete note (protected)

### Users
- `GET /users/me` - Get user profile (protected)
- `GET /users/:id` - Get user by ID (protected)

## Database Schema

### Users Table
```typescript
{
  id: UUID (PK)
  email: string (unique)
  password: string (nullable for OAuth users)
  fullName: string
  provider: 'local' | 'google'
  providerId: string (nullable)
  avatarUrl: string (nullable)
  createdAt: timestamp
  updatedAt: timestamp
}
```

### Notes Table
```typescript
{
  id: UUID (PK)
  title: string
  content: text
  userId: UUID (FK -> users.id)
  createdAt: timestamp
  updatedAt: timestamp
}
```

## Project Structure

```
src/
├── auth/
│   ├── dto/
│   │   └── auth.dto.ts
│   ├── guards/
│   │   ├── jwt-auth.guard.ts
│   │   └── google-auth.guard.ts
│   ├── strategies/
│   │   ├── jwt.strategy.ts
│   │   └── google.strategy.ts
│   ├── auth.controller.ts
│   ├── auth.service.ts
│   └── auth.module.ts
├── users/
│   ├── entities/
│   │   └── user.entity.ts
│   ├── users.controller.ts
│   ├── users.service.ts
│   └── users.module.ts
├── notes/
│   ├── dto/
│   │   └── note.dto.ts
│   ├── entities/
│   │   └── note.entity.ts
│   ├── notes.controller.ts
│   ├── notes.service.ts
│   └── notes.module.ts
├── app.controller.ts
├── app.service.ts
├── app.module.ts
└── main.ts
```

## Testing

```bash
# Unit tests
npm run test

# E2E tests
npm run test:e2e

# Test coverage
npm run test:cov
```