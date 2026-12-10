import "dotenv/config";
import { execFileSync } from "node:child_process";
import { amplifyDatabaseEnabled, demoEnabled } from "../lib/demo/config";

async function main() {
  if (!demoEnabled()) throw new Error("Set COMAL_DEMO=true only for an isolated demo app and database");
  for (const key of ["AUTH_SECRET", "PIN_LOOKUP_SECRET", "INSTALLATION_SECRET"]) {
    if (!process.env[key] || process.env[key]!.length < 32) throw new Error(`Configure ${key} with at least 32 characters`);
  }
  execFileSync(process.execPath, ["scripts/migration-manifest.mjs", "--check"], { stdio: "inherit" });
  execFileSync(process.execPath, ["scripts/amplify-migrations.mjs"], { stdio: "inherit" });
  if (!amplifyDatabaseEnabled()) {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { stdio: "inherit" });
  }
  // Amplify applies the generated SQL before starting this build command.
  const { default: prisma } = await import("../lib/prisma");
  try {
    const { migrationsComplete } = await import("../lib/deployment");
    if (!await migrationsComplete(prisma)) throw new Error("Demo schema or migration history is incomplete");
    const { initializeDemo } = await import("../lib/demo/seed");
    console.log(`Demo data: ${await initializeDemo(prisma)}.`);
  } finally { await prisma.$disconnect(); }
}

main().catch(error => { console.error(error instanceof Error ? error.message : "Demo preparation failed"); process.exitCode = 1; });
