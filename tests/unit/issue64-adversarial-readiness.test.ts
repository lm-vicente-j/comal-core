import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  omittedDirectory: null as string | null,
  migrations: [] as Array<{
    migration_name: string;
    checksum: string;
    finished_at: Date;
    rolled_back_at: null;
  }>,
  queries: [] as string[],
  actualDatabase: "comal_installation_test_e2e",
  actualSeededDatabase: "seeded_test_e2e",
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    $queryRaw: async (sql: TemplateStringsArray) => sql.join("").includes("_prisma_migrations")
      ? fixture.migrations
      : [{ connected: 1 }],
    installationState: { findUnique: async () => ({ id: 1, initializedAt: new Date() }) },
  },
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readdir: async (directory: string, options: { withFileTypes: true }) => {
      const entries = await actual.readdir(directory, options);
      return entries.filter(entry => entry.name !== fixture.omittedDirectory);
    },
    readFile: async (filename: string) => {
      if (fixture.omittedDirectory && filename.includes(`${path.sep}${fixture.omittedDirectory}${path.sep}`)) {
        throw new Error("ENOENT: migration directory absent from the artifact");
      }
      return actual.readFile(filename);
    },
  };
});

vi.mock("pg", () => ({
  Client: class {
    constructor(private options: { connectionString: string }) {}
    async connect() {}
    async end() {}
    async query(sql: string) {
      fixture.queries.push(sql);
      const seededUrl = process.env.E2E_DATABASE_URL;
      const isSeeded = seededUrl && new URL(this.options.connectionString).pathname === new URL(seededUrl).pathname;
      return {
        rows: sql.includes("current_database()") ? [{ name: isSeeded ? fixture.actualSeededDatabase : fixture.actualDatabase }] : sql.includes("pg_tables")
          ? [{ tablename: "users" }, { tablename: "installationState" }]
          : [],
      };
    }
  },
}));

import { getDeploymentStatus, migrationsComplete } from "@/lib/deployment";
import installationSetup from "../helpers/installation-global-setup";

const missingMigration = "20261126120100_cash_handovers";
const migrationsDirectory = path.resolve("prisma/migrations");

beforeEach(() => {
  fixture.omittedDirectory = null;
  fixture.queries = [];
  fixture.actualDatabase = "comal_installation_test_e2e";
  fixture.actualSeededDatabase = "seeded_test_e2e";
  fixture.migrations = readdirSync(migrationsDirectory, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== missingMigration)
    .map(entry => ({
      migration_name: entry.name,
      checksum: createHash("sha256")
        .update(readFileSync(path.join(migrationsDirectory, entry.name, "migration.sql")))
        .digest("hex"),
      finished_at: new Date(),
      rolled_back_at: null,
    }));
  vi.stubEnv("DATABASE_URL", "postgresql://fixture@localhost/comal_adversarial_test");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("AUTH_URL", "http://localhost:3000");
  vi.stubEnv("AUTH_TRUST_HOST", "true");
  vi.stubEnv("AUTH_SECRET", "adversarial-auth-secret-only-for-tests");
  vi.stubEnv("PIN_LOOKUP_SECRET", "adversarial-pin-secret-only-for-tests");
});

afterEach(() => vi.unstubAllEnvs());

describe("issue 64 adversarial deployment regressions", () => {
  it("keeps an unapplied release migration blocking when its directory is omitted from the artifact", async () => {
    // The same ledger must not become healthy merely because packaging lost a file.
    expect(await migrationsComplete()).toBe(false);
    fixture.omittedDirectory = missingMigration;

    expect((await getDeploymentStatus()).state).toBe("NOT_CONFIGURED");
  });

  it("rejects the seeded E2E database before TRUNCATE when only the connection query differs", async () => {
    const url = "postgresql://fixture@localhost:5432/comal_installation_test_e2e";
    vi.stubEnv("INSTALLATION_DATABASE_URL", url);
    vi.stubEnv("E2E_DATABASE_URL", `${url}?application_name=seeded-e2e`);

    let error: unknown;
    try {
      await installationSetup();
    } catch (caught) {
      error = caught;
    }

    expect.soft(error).toBeInstanceOf(Error);
    expect(fixture.queries.some(sql => sql.startsWith("TRUNCATE"))).toBe(false);
  });

  it("requires the release SQL files even when every migration is recorded as applied", async () => {
    fixture.migrations.push({
      migration_name: missingMigration,
      checksum: createHash("sha256").update(readFileSync(path.join(migrationsDirectory, missingMigration, "migration.sql"))).digest("hex"),
      finished_at: new Date(),
      rolled_back_at: null,
    });
    expect(await migrationsComplete()).toBe(true);
    fixture.omittedDirectory = missingMigration;
    expect(await migrationsComplete()).toBe(false);
  });

  it("refuses a pooler connection reaching another database before deleting anything", async () => {
    vi.stubEnv("INSTALLATION_DATABASE_URL", "postgresql://fixture@localhost/comal_installation_test_e2e");
    vi.stubEnv("E2E_DATABASE_URL", "postgresql://fixture@localhost/seeded_test_e2e");
    fixture.actualDatabase = "seeded_test_e2e";
    await expect(installationSetup()).rejects.toThrow("does not reach the dedicated database");
    expect(fixture.queries.some(sql => sql.startsWith("TRUNCATE"))).toBe(false);
  });

  it("still initializes a verified dedicated database with a different name", async () => {
    vi.stubEnv("INSTALLATION_DATABASE_URL", "postgresql://fixture@localhost/comal_installation_test_e2e");
    vi.stubEnv("E2E_DATABASE_URL", "postgresql://fixture@localhost/seeded_test_e2e");
    await expect(installationSetup()).resolves.toBeUndefined();
    expect(fixture.queries.some(sql => sql.startsWith("TRUNCATE"))).toBe(true);
  });

  it("rejects unsupported socket URI identities before truncating the installation database", async () => {
    vi.stubEnv("INSTALLATION_DATABASE_URL", "postgresql://fixture@localhost/comal_installation_test_e2e");
    vi.stubEnv("E2E_DATABASE_URL", "socket:/seeded_test_e2e?db=comal_installation_test_e2e");
    await expect(installationSetup()).rejects.toThrow();
    expect(fixture.queries.some(sql => sql.startsWith("TRUNCATE"))).toBe(false);
  });

  it("refuses two pooler aliases reaching the same actual installation database before truncating", async () => {
    vi.stubEnv("INSTALLATION_DATABASE_URL", "postgresql://fixture@localhost/comal_installation_test_e2e");
    vi.stubEnv("E2E_DATABASE_URL", "postgresql://fixture@localhost/seeded_test_e2e");
    fixture.actualSeededDatabase = "comal_installation_test_e2e";

    await expect(installationSetup()).rejects.toThrow();
    expect(fixture.queries.some(sql => sql.startsWith("TRUNCATE"))).toBe(false);
  });
});
