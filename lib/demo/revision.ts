import { createHash } from "node:crypto";
import prisma from "../prisma";

// Small, disposable demo datasets only. PostgreSQL MVCC exposes committed rows,
// so updates, deletes and rollbacks are observed correctly across compute instances.
// Exclude auth-rate/session bookkeeping to avoid self-triggering refresh loops.
const TABLES = ["sales", "sale_items", "sale_item_consumptions", "debtors", "customer", "products", "recipes", "supplies", "jornada", "cash_count", "bill", "salary", "savings_movement", "savings_goal", "savings_goal_movement", "users", "terminal", "terminalRequest", "rolePermission", "setting"] as const;

export async function demoRevision() {
  // Table names are fixed source constants, never request input. One statement
  // gives every table the same MVCC snapshot, including concurrent commits.
  const query = TABLES.map(table => `SELECT '${table}' AS name, count(*)::text AS count, COALESCE(sum(xmin::text::bigint), 0)::text AS version FROM public."${table}"`).join(" UNION ALL ");
  const rows = await prisma.$queryRawUnsafe<Array<{ name: string; count: string; version: string }>>(query);
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}
