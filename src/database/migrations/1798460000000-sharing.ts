import { MigrationInterface, QueryRunner } from 'typeorm';

export class Sharing1798460000000 implements MigrationInterface {
  name = 'Sharing1798460000000';

  async up(runner: QueryRunner) {
    await runner.query(`
      CREATE TABLE "note_members" (
        "note_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "role" varchar(10) NOT NULL,
        "change_seq" bigint NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "left_at" timestamptz,
        "decided_at" timestamptz,
        CONSTRAINT "PK_note_members" PRIMARY KEY ("note_id", "user_id"),
        CONSTRAINT "FK_note_members_note" FOREIGN KEY ("note_id")
          REFERENCES "notes" ("id") ON DELETE CASCADE,
        CONSTRAINT "FK_note_members_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE
      )
    `);
    await runner.query(
      `CREATE INDEX "IDX_note_members_user_change" ON "note_members" ("user_id", "change_seq")`,
    );
    await runner.query(`
      INSERT INTO "note_members"
        ("note_id", "user_id", "role", "change_seq", "created_at")
      SELECT "id", "owner_id", 'owner', "change_seq", "created_at" FROM "notes"
    `);
    await runner.query(`DROP INDEX "IDX_notes_owner_change"`);
    await runner.query(`ALTER TABLE "notes" DROP COLUMN "change_seq"`);
    await runner.query(
      `CREATE INDEX "IDX_notes_owner" ON "notes" ("owner_id")`,
    );
    await runner.query(`
      CREATE TABLE "note_links" (
        "note_id" uuid NOT NULL,
        "role" varchar(10) NOT NULL,
        "token" varchar(32) NOT NULL,
        "created_at" timestamptz NOT NULL,
        CONSTRAINT "PK_note_links" PRIMARY KEY ("note_id", "role"),
        CONSTRAINT "UQ_note_links_token" UNIQUE ("token"),
        CONSTRAINT "FK_note_links_note" FOREIGN KEY ("note_id")
          REFERENCES "notes" ("id") ON DELETE CASCADE
      )
    `);
  }

  async down(runner: QueryRunner) {
    await runner.query(`DROP TABLE "note_links"`);
    await runner.query(`DROP INDEX "IDX_notes_owner"`);
    await runner.query(
      `ALTER TABLE "notes" ADD "change_seq" bigint NOT NULL DEFAULT 0`,
    );
    await runner.query(`
      UPDATE "notes" SET "change_seq" = "m"."change_seq"
      FROM "note_members" "m"
      WHERE "m"."note_id" = "notes"."id" AND "m"."user_id" = "notes"."owner_id"
    `);
    await runner.query(
      `CREATE INDEX "IDX_notes_owner_change" ON "notes" ("owner_id", "change_seq")`,
    );
    await runner.query(`DROP TABLE "note_members"`);
  }
}
