import { MigrationInterface, QueryRunner } from 'typeorm';

export class Sync1798380000000 implements MigrationInterface {
  name = 'Sync1798380000000';

  async up(runner: QueryRunner) {
    await runner.query(`DROP TABLE "notes"`);
    await runner.query(
      `ALTER TABLE "users" ADD "change_seq" bigint NOT NULL DEFAULT 0`,
    );
    await runner.query(`
      CREATE TABLE "notes" (
        "id" uuid PRIMARY KEY,
        "owner_id" uuid NOT NULL,
        "version" integer NOT NULL DEFAULT 0,
        "change_seq" bigint NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz,
        CONSTRAINT "FK_notes_owner" FOREIGN KEY ("owner_id")
          REFERENCES "users" ("id") ON DELETE CASCADE
      )
    `);
    await runner.query(
      `CREATE INDEX "IDX_notes_owner_change" ON "notes" ("owner_id", "change_seq")`,
    );
    await runner.query(`
      CREATE TABLE "note_updates" (
        "note_id" uuid NOT NULL,
        "version" integer NOT NULL,
        "data" bytea NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_note_updates" PRIMARY KEY ("note_id", "version"),
        CONSTRAINT "FK_note_updates_note" FOREIGN KEY ("note_id")
          REFERENCES "notes" ("id") ON DELETE CASCADE
      )
    `);
  }

  async down(runner: QueryRunner) {
    await runner.query(`DROP TABLE "note_updates", "notes"`);
    await runner.query(`ALTER TABLE "users" DROP COLUMN "change_seq"`);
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
}
