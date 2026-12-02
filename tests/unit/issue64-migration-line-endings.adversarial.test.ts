import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import manifest from "@/lib/migration-manifest.json";

it("accepts the release migration inventory after a Git Windows checkout", () => {
  const root = mkdtempSync(path.join(tmpdir(), "comal-migration-crlf-"));
  try {
    mkdirSync(path.join(root, "scripts"));
    mkdirSync(path.join(root, "lib"));
    writeFileSync(path.join(root, "scripts/migration-manifest.mjs"), readFileSync("scripts/migration-manifest.mjs"));
    writeFileSync(path.join(root, "lib/migration-manifest.json"), JSON.stringify(manifest));
    for (const migration of manifest) {
      const directory = path.join(root, "prisma/migrations", migration.name);
      mkdirSync(directory, { recursive: true });
      writeFileSync(path.join(directory, "migration.sql"), readFileSync(path.join("prisma/migrations", migration.name, "migration.sql"), "utf8").replace(/\r\n/g, "\n"));
    }
    const check = () => spawnSync(process.execPath, [path.join(root, "scripts/migration-manifest.mjs"), "--check"], { encoding: "utf8" });
    const control = check();
    expect(control.status, control.stderr).toBe(0);
    // Honor a repository LF policy if one is added; exercise Git's conversion
    // rather than forcing a checkout that such a policy would prevent.
    if (existsSync(".gitattributes")) writeFileSync(path.join(root, ".gitattributes"), readFileSync(".gitattributes"));
    for (const args of [["init", "--quiet"], ["-c", "core.autocrlf=false", "add", "."]]) {
      const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
      expect(result.status, result.stderr).toBe(0);
    }
    for (const migration of manifest) rmSync(path.join(root, "prisma/migrations", migration.name, "migration.sql"));
    const checkout = spawnSync("git", ["-c", "core.autocrlf=true", "checkout-index", "--all", "--force"], { cwd: root, encoding: "utf8" });
    expect(checkout.status, checkout.stderr).toBe(0);
    const windowsCheckout = check();
    expect(windowsCheckout.status, windowsCheckout.stderr).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
