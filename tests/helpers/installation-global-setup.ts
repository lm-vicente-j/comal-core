import { Client } from "pg";
import { assertTestDatabase, testEnv } from "./test-env";
import { runtimePoolOptions } from "../../lib/database-pool";

function databaseName(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("Installation fixtures require postgres:// or postgresql:// connection URLs");
  }
  return decodeURIComponent(parsed.pathname.slice(1));
}

export default async function setup() {
  const url = process.env.INSTALLATION_DATABASE_URL;
  assertTestDatabase(url);
  const installationName = databaseName(url);
  const seededUrl = testEnv("E2E_DATABASE_URL");
  const seededName = seededUrl ? databaseName(seededUrl) : null;
  // Reject obvious collisions before connecting; pooler aliases are checked below.
  if (!installationName.endsWith("_installation_test_e2e") || installationName === seededName) {
    throw new Error("Use a dedicated *_installation_test_e2e database, separate from seeded E2E_DATABASE_URL");
  }
  const client = new Client(runtimePoolOptions({ DATABASE_URL: url }));
  try {
    await client.connect();
    const actual = await client.query<{ name: string }>("SELECT pg_catalog.current_database() AS name");
    if (actual.rows[0]?.name !== installationName) {
      throw new Error("The installation fixture connection does not reach the dedicated database");
    }
    if (seededUrl) {
      const seeded = new Client(runtimePoolOptions({ DATABASE_URL: seededUrl }));
      try {
        await seeded.connect();
        const identity = await seeded.query<{ name: string }>("SELECT pg_catalog.current_database() AS name");
        if (!identity.rows[0]?.name || identity.rows[0].name === actual.rows[0].name) {
          throw new Error("Installation and seeded E2E connections must reach separate databases");
        }
      } finally { await seeded.end(); }
    }
    const tables = await client.query<{ tablename: string }>("SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'");
    const names = tables.rows.map(row => `"public"."${row.tablename.replaceAll('"', '""')}"`).join(", ");
    await client.query(`TRUNCATE ${names} RESTART IDENTITY CASCADE`);
    await client.query('INSERT INTO public."installationState" (id, "updatedAt") VALUES (1, NOW())');
  } finally { await client.end(); }
}
