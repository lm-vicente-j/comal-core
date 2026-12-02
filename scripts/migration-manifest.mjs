import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = path.join(root, "prisma/migrations");
const target = path.join(root, "lib/migration-manifest.json");
const manifest = readdirSync(directory, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => ({
    name: entry.name,
    checksum: createHash("sha256").update(readFileSync(path.join(directory, entry.name, "migration.sql"))).digest("hex"),
  }))
  .sort((left, right) => left.name.localeCompare(right.name));

if (process.argv.includes("--write")) {
  writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`);
} else {
  const expected = JSON.parse(readFileSync(target, "utf8"));
  if (!manifest.length || JSON.stringify(expected) !== JSON.stringify(manifest)) {
    throw new Error("Migration inventory differs from the release manifest. Review the SQL and run npm run migrations:manifest.");
  }
}
