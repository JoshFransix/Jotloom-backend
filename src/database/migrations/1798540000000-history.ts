import { MigrationInterface, QueryRunner } from 'typeorm';
import * as Y from 'yjs';

export class History1798540000000 implements MigrationInterface {
  name = 'History1798540000000';

  async up(runner: QueryRunner) {
    await runner.query(`
      CREATE TABLE "note_edits" (
        "note_id" uuid NOT NULL,
        "first_version" integer NOT NULL,
        "last_version" integer NOT NULL,
        "author_ids" uuid array NOT NULL,
        "started_at" timestamptz NOT NULL,
        "ended_at" timestamptz NOT NULL,
        "is_closed" boolean NOT NULL DEFAULT false,
        "data" bytea NOT NULL,
        CONSTRAINT "PK_note_edits" PRIMARY KEY ("note_id", "first_version"),
        CONSTRAINT "FK_note_edits_note" FOREIGN KEY ("note_id")
          REFERENCES "notes" ("id") ON DELETE CASCADE
      )
    `);

    // Nobody kept track of who wrote what so far, so history starts with
    // everything up to now in one piece.
    const notes: { id: string }[] = await runner.query(
      `SELECT "id" FROM "notes" WHERE "deleted_at" IS NULL AND "id" <> "owner_id"`,
    );
    for (const { id } of notes) {
      const updates: { data: Buffer }[] = await runner.query(
        `SELECT "data" FROM "note_updates" WHERE "note_id" = $1 ORDER BY "version"`,
        [id],
      );
      if (updates.length === 0) continue;
      const data = Buffer.from(Y.mergeUpdates(updates.map(({ data }) => data)));
      await runner.query(
        `INSERT INTO "note_edits"
           ("note_id", "first_version", "last_version", "author_ids", "started_at", "ended_at", "is_closed", "data")
         SELECT "id", 1, "version", ARRAY["owner_id"], "created_at", "updated_at", true, $2
         FROM "notes" WHERE "id" = $1`,
        [id, data],
      );
    }
  }

  async down(runner: QueryRunner) {
    await runner.query(`DROP TABLE "note_edits"`);
  }
}
