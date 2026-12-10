import { Pool } from "pg";
import { readFile, readdir } from "node:fs/promises";
import { demoTestEnv } from "./demo-env";
import { execFileSync } from "node:child_process";

export default async function setup() {
  const env = demoTestEnv();
  Object.assign(process.env, env);
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  try {
    // Guarded by assertTestDatabase; never touches the development or cloud DB.
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    for (const file of (await readdir("migrations")).filter(name => name.endsWith(".sql")).sort()) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(await readFile(`migrations/${file}`, "utf8"));
        // A migration containing COMMIT would otherwise silently pass this test.
        await client.query("SAVEPOINT comal_migration_still_atomic");
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    }
  } finally { await pool.end(); }
  // Prisma's generated client is ESM. Use tsx rather than Playwright's CJS loader.
  execFileSync(process.execPath, ["--import", "tsx", "scripts/demo-prepare.ts"], { env: { ...process.env, ...env }, stdio: "inherit" });
}
