import type { Prisma } from "@/app/generated/prisma/client";
import { savingsReceiptPrefix } from "@/lib/savings-ledger";
import { toSafeInteger } from "@/lib/scaled-values";

export async function readSavingsCashFlow(db: Prisma.TransactionClient, jornadaId: number) {
    const [deposits, returns] = await Promise.all([
        db.savings_movement.aggregate({ where: { jornadaId, balanceDirection: "DEPOSIT" }, _sum: { amountCents: true } }),
        db.savings_movement.aggregate({ where: { jornadaId, balanceDirection: "WITHDRAW", operationDetails: { startsWith: savingsReceiptPrefix("return") } }, _sum: { amountCents: true } }),
    ]);
    return { deposits: deposits._sum.amountCents ?? BigInt(0), returns: returns._sum.amountCents ?? BigInt(0) };
}

export async function readSavingsBalance(db: Prisma.TransactionClient) {
    const [deposits, withdrawals, allocations] = await Promise.all([
        db.savings_movement.aggregate({ where: { balanceDirection: "DEPOSIT" }, _sum: { amountCents: true } }),
        db.savings_movement.aggregate({ where: { balanceDirection: "WITHDRAW" }, _sum: { amountCents: true } }),
        db.savings_goal_movement.aggregate({ _sum: { balanceChangeCents: true } }),
    ]);
    const deposited = deposits._sum.amountCents ?? BigInt(0);
    const withdrawn = withdrawals._sum.amountCents ?? BigInt(0);
    const balance = deposited - withdrawn;
    const reserved = allocations._sum.balanceChangeCents ?? BigInt(0);
    if (reserved < BigInt(0) || balance < reserved) throw new Error("INCONSISTENT_SAVINGS_BALANCE");
    return { deposited: toSafeInteger(deposited), withdrawn: toSafeInteger(withdrawn), balance: toSafeInteger(balance), reserved: toSafeInteger(reserved), available: toSafeInteger(balance - reserved) };
}

export async function readNetSavingsCashOut(db: Prisma.TransactionClient, jornadaId: number) {
    const flow = await readSavingsCashFlow(db, jornadaId);
    return flow.deposits - flow.returns;
}
