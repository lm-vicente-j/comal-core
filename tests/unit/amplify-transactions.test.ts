import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { amplifyTransactionBody, postgresStatements } from "../../scripts/postgres-statements.mjs";
import manifest from "../../lib/migration-manifest.json";

describe("Amplify migration transactions", () => {
  it("removes top-level wrappers without changing quoted function bodies or strings", () => {
    const body = `DO $body$ BEGIN PERFORM 'COMMIT;'; END; $body$;\nSELECT 'BEGIN; COMMIT;', E'escaped\\\'; COMMIT;';\n/* outer /* nested ; */ comment */ SELECT "COMMIT;";\n`;
    expect(amplifyTransactionBody(`BEGIN;\n${body}COMMIT;`)).toBe(`\n${body}`);
    expect(postgresStatements(body).map(statement => statement.command)).toEqual([
      "DO <quoted>", "SELECT <quoted> , E <quoted>", "SELECT <quoted>", "",
    ]);
  });

  it("handles transaction aliases but rejects rollback semantics and unfinished SQL", () => {
    expect(amplifyTransactionBody("START TRANSACTION;\nSELECT 1;\nEND WORK;")).toBe("\nSELECT 1;\n");
    for (const sql of ["ROLLBACK;", "ABORT;", "COMMIT AND CHAIN;", "BEGIN ISOLATION LEVEL SERIALIZABLE;", "PREPARE TRANSACTION 'x';", "SELECT 'unfinished", "DO $body$ BEGIN;", "/* unfinished"]) {
      expect(() => amplifyTransactionBody(sql)).toThrow();
    }
  });

  it("keeps every generated migration inside Amplify's transaction", () => {
    for (const migration of manifest) {
      const sql = readFileSync(`migrations/${migration.name}.sql`, "utf8");
      const controls = postgresStatements(sql).filter(statement => /^(?:BEGIN|COMMIT|END|ROLLBACK|ABORT|START TRANSACTION)\b/i.test(statement.command));
      expect(controls, migration.name).toEqual([]);
    }
    // END inside the immutable cash-count trigger is a PL/pgSQL block boundary.
    expect(readFileSync("migrations/20261125140000_cash_counts_collection_attribution.sql", "utf8")).toContain("END;");
  });
});
