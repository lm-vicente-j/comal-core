import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import type { Prisma } from "@/app/generated/prisma/client";
import prisma from "./prisma";
import { databaseUrl } from "./database-env";
import { canonicalOrigin, trustHost, validateRequestOrigin } from "./canonical-origin";
import { hasBusinessData, installationSecret } from "./installation";
import migrationManifest from "./migration-manifest.json";
import { amplifyDatabaseEnabled } from "./demo/config";

export type DeploymentState = "NOT_CONFIGURED" | "READY_FOR_ADMIN_SETUP" | "READY_FOR_LOGIN";
export interface DeploymentCheck { id: string; ok: boolean; message: string }
export interface DeploymentStatus { state: DeploymentState; checks: DeploymentCheck[] }

export async function migrationsComplete(db: typeof prisma | Prisma.TransactionClient = prisma): Promise<boolean> {
  try {
    if (!migrationManifest.length) return false;
    const directory = path.join(process.cwd(), "prisma/migrations");
    const filesMatch = await Promise.all(migrationManifest.map(async migration => {
      const sql = await readFile(path.join(directory, migration.name, "migration.sql"));
      return createHash("sha256").update(sql).digest("hex") === migration.checksum;
    }));
    if (filesMatch.some(matches => !matches)) return false;
    const rows = await db.$queryRaw<Array<{ migration_name: string; checksum: string; finished_at: Date | null; rolled_back_at: Date | null }>>`
      SELECT migration_name, checksum, finished_at, rolled_back_at FROM public."_prisma_migrations"`;
    if (rows.some(row => !row.finished_at && !row.rolled_back_at)) return false;
    return migrationManifest.every(migration => rows.some(row => row.migration_name === migration.name && row.checksum === migration.checksum && row.finished_at && !row.rolled_back_at));
  } catch {
    return false;
  }
}

/** No persistent availability cache; only fixed, sanitized messages leave here. */
export async function getDeploymentStatus(requestHeaders?: Headers, protocol?: string): Promise<DeploymentStatus> {
  const checks: DeploymentCheck[] = [];
  const check = (id: string, ok: boolean, message: string) => { checks.push({ id, ok, message }); return ok; };
  let origin: URL | undefined;
  try { origin = canonicalOrigin(); } catch { /* reported below */ }
  check("origin", Boolean(origin), "Configura AUTH_URL con un origen válido y HTTPS; HTTP solo se admite en los entornos locales documentados.");
  let trustValid = false;
  try { trustValid = !origin || origin.protocol === "http:" ? (trustHost(), true) : trustHost(); } catch { /* reported below */ }
  check("proxy", trustValid, "Configura AUTH_TRUST_HOST como true o false; HTTPS requiere true y un proxy que sobrescriba las cabeceras reenviadas.");
  for (const key of ["AUTH_SECRET", "PIN_LOOKUP_SECRET"] as const) {
    check(key, Boolean(process.env[key] && process.env[key]!.length >= 32), `Configura ${key} con al menos 32 caracteres aleatorios.`);
  }
  if (requestHeaders && origin && trustValid) {
    let valid = false;
    try { validateRequestOrigin(requestHeaders, protocol); valid = true; } catch { /* reported below */ }
    check("request", valid, "Verifica que el host, puerto y protocolo públicos y las cabeceras del proxy coincidan con AUTH_URL.");
  }
  let connected = false;
  if (databaseUrl() || amplifyDatabaseEnabled()) {
    try { await prisma.$queryRaw`SELECT 1`; connected = true; } catch { /* never return SQL or connection strings */ }
  }
  check("database", connected, "Verifica la conexión de runtime y la disponibilidad de la base de datos.");
  let migrated = false;
  if (connected) {
    try { migrated = await migrationsComplete(); } catch { /* includes missing deployed migration files */ }
  }
  check("migrations", migrated, "Aplica todas las migraciones de esta versión y resuelve las migraciones fallidas; incluye sus archivos en el despliegue.");
  let eligible = false;
  if (migrated) {
    try {
      const marker = await prisma.installationState.findUnique({ where: { id: 1 } });
      check("installation", Boolean(marker), "Falta el marcador de instalación. Restaura el estado persistente con ayuda del administrador; no reinicies el alta inicial.");
      eligible = Boolean(marker && !marker.initializedAt && await prisma.users.count() === 0 && !(await hasBusinessData()));
    } catch {
      check("installation", false, "No se pudo verificar el estado persistente de instalación.");
    }
  }
  if (eligible) check("INSTALLATION_SECRET", Boolean(installationSecret()), "Configura INSTALLATION_SECRET con al menos 32 caracteres para autorizar al primer propietario.");
  return { state: checks.some(item => !item.ok) ? "NOT_CONFIGURED" : eligible ? "READY_FOR_ADMIN_SETUP" : "READY_FOR_LOGIN", checks };
}
