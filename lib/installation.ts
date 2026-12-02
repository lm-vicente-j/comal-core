import type { Prisma } from "@/app/generated/prisma/client";
import prisma from "./prisma";

type Database = typeof prisma | Prisma.TransactionClient;

// Keep the historical bootstrap eligibility predicate intact.
export async function hasBusinessData(db: Database = prisma): Promise<boolean> {
  const rows = await db.$queryRaw<Array<{ populated: boolean }>>`
    SELECT (
      EXISTS (SELECT 1 FROM public."users") OR EXISTS (SELECT 1 FROM public."sales") OR
      EXISTS (SELECT 1 FROM public."products") OR EXISTS (SELECT 1 FROM public."customer") OR
      EXISTS (SELECT 1 FROM public."setting") OR EXISTS (SELECT 1 FROM public."jornada") OR
      EXISTS (SELECT 1 FROM public."supplies") OR EXISTS (SELECT 1 FROM public."recipes") OR
      EXISTS (SELECT 1 FROM public."salary") OR EXISTS (SELECT 1 FROM public."debtors") OR
      EXISTS (SELECT 1 FROM public."bill") OR EXISTS (SELECT 1 FROM public."sale_items") OR
      EXISTS (SELECT 1 FROM public."sale_item_consumptions") OR EXISTS (SELECT 1 FROM public."savings_movement") OR
      EXISTS (SELECT 1 FROM public."savings_goal") OR EXISTS (SELECT 1 FROM public."savings_goal_movement")
    ) AS populated`;
  return rows[0]?.populated === true;
}

export function installationSecret(): string | null {
  const secret = process.env.INSTALLATION_SECRET;
  return secret && secret.length >= 32 ? secret : null;
}
