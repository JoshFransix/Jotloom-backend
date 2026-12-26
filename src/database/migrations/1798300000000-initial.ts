import { MigrationInterface, QueryRunner } from 'typeorm';

export class Initial1798300000000 implements MigrationInterface {
  name = 'Initial1798300000000';

  async up(runner: QueryRunner) {
    await runner.query(`
      CREATE TABLE "users" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "email" varchar(254) NOT NULL,
        "password_hash" varchar,
        "full_name" varchar(100) NOT NULL,
        "avatar_url" varchar,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_users_email" UNIQUE ("email")
      )
    `);
    await runner.query(`
      CREATE TABLE "identities" (
        "provider" varchar(20) NOT NULL,
        "subject" varchar NOT NULL,
        "user_id" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_identities" PRIMARY KEY ("provider", "subject"),
        CONSTRAINT "FK_identities_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE
      )
    `);
    await runner.query(
      `CREATE INDEX "IDX_identities_user" ON "identities" ("user_id")`,
    );
    await runner.query(`
      CREATE TABLE "sessions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "secret_hash" char(64) NOT NULL,
        "previous_hash" char(64),
        "rotated_at" timestamptz NOT NULL DEFAULT now(),
        "expires_at" timestamptz NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_sessions_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE
      )
    `);
    await runner.query(
      `CREATE INDEX "IDX_sessions_user" ON "sessions" ("user_id")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_sessions_expires" ON "sessions" ("expires_at")`,
    );
    await runner.query(`
      CREATE TABLE "notes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "title" varchar(200) NOT NULL,
        "content" text NOT NULL,
        "user_id" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_notes_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE
      )
    `);
    await runner.query(
      `CREATE INDEX "IDX_notes_user_created" ON "notes" ("user_id", "created_at")`,
    );
  }

  async down(runner: QueryRunner) {
    await runner.query(`DROP TABLE "notes", "sessions", "identities", "users"`);
  }
}
