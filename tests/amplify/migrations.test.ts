import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../app/generated/prisma/client";
import { assertTestDatabase } from "../helpers/test-env";
import manifest from "../../lib/migration-manifest.json";

const url = process.env.AMPLIFY_MIGRATION_TEST_DATABASE_URL;
assertTestDatabase(url);
const pool = new Pool({ connectionString: url });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
const failedIndex = manifest.findIndex(migration => migration.name === "20260720154500_remove_auto_closed_jornada_status");

async function apply(sql: string, connection?: PoolClient) {
  const client = connection ?? await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(sql);
    // Like Amplify, require the migration to leave the enclosing transaction open.
    await client.query("SAVEPOINT comal_migration_still_atomic");
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { if (!connection) client.release(); }
}

async function applyRange(start: number, end = manifest.length) {
  for (const migration of manifest.slice(start, end)) {
    await apply(await readFile(`migrations/${migration.name}.sql`, "utf8"));
  }
}

async function assertReady() {
  const { migrationsComplete } = await import("../../lib/deployment");
  expect(await migrationsComplete(prisma)).toBe(true);
  const rows = (await pool.query('SELECT migration_name, checksum FROM public."_prisma_migrations" ORDER BY migration_name')).rows;
  expect(rows).toEqual(manifest.map(migration => ({ migration_name: migration.name, checksum: migration.checksum })));
}

beforeEach(async () => { await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public"); });
afterAll(async () => { await prisma.$disconnect(); await pool.end(); });

describe("Amplify migration deployment", () => {
  it("applies all 33 files atomically and preserves the original Prisma history", async () => {
    await applyRange(0);
    await assertReady();
  });

  it("rolls schema and history back together when a migration fails", async () => {
    const first = await readFile(`migrations/${manifest[0].name}.sql`, "utf8");
    await expect(apply(`${first}\nSELECT 1 / 0;`)).rejects.toThrow();
    const result = await pool.query(`SELECT to_regclass('public."User"') AS users, to_regclass('public._prisma_migrations') AS history`);
    expect(result.rows[0]).toEqual({ users: null, history: null });
  });

  for (const historyCommitted of [false, true]) {
    it(`recovers the reported 15-migration deployment with a committed enum and historyCommitted=${historyCommitted}`, async () => {
      expect(failedIndex).toBe(15);
      await applyRange(0, failedIndex);
      const user = (await pool.query(`INSERT INTO users (name, role, active) VALUES ('Preserved owner', 'ADMIN', true) RETURNING id`)).rows[0];
      await pool.query(`INSERT INTO jornada ("openedBy", "openingAmount", status) VALUES ($1, 423, 'AUTO_CLOSED')`, [user.id]);
      const migration = manifest[failedIndex];
      const legacy = await readFile(`prisma/migrations/${migration.name}/migration.sql`, "utf8");
      const suffix = historyCommitted ? `\nINSERT INTO public."_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
        VALUES ('${randomUUID()}', '${migration.checksum}', now(), '${migration.name}', 1);` : "";
      // Prove the previous wrapper escapes the outer transaction and persists DDL.
      await expect(apply(legacy + suffix)).rejects.toThrow("SAVEPOINT can only be used in transaction blocks");
      expect((await pool.query("SELECT enum_range(NULL::public.\"JornadaStatus\")::text AS labels")).rows[0].labels).toBe("{OPEN,CLOSED}");
      await applyRange(failedIndex);
      await assertReady();
      expect((await pool.query(`SELECT status::text, "openingAmountCents"::text AS amount FROM jornada`)).rows).toEqual([{ status: "CLOSED", amount: "42300" }]);
      expect((await pool.query("SELECT name FROM users")).rows).toEqual([{ name: "Preserved owner" }]);
    });
  }

  it("refuses an unexpected enum state without rewriting history", async () => {
    await applyRange(0, failedIndex);
    await pool.query('ALTER TYPE "JornadaStatus" ADD VALUE \'UNKNOWN\'');
    await expect(apply(await readFile(`migrations/${manifest[failedIndex].name}.sql`, "utf8"))).rejects.toThrow("Unexpected JornadaStatus labels");
    expect((await pool.query('SELECT count(*)::int AS count FROM public."_prisma_migrations"')).rows[0].count).toBe(15);
  });
});
