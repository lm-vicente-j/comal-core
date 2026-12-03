"use server";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/app/generated/prisma/client";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { canCurrentUser } from "@/lib/server-permissions";
import { revalidatePath } from "next/cache";
import { publishChange } from "@/lib/realtime/broker";
import { acquireExpenseLedgerLock, acquireSavingsPoolLock, lockOpenJornada } from "@/lib/ticket-reservations";
import { actionFail, actionOk, type ActionResult } from "@/lib/action-result";
import { createPaginationSchema, getPaginationMeta, getPaginationOffset, escapeListSearch, type PaginationOptions } from "@/lib/pagination";
import { isCalendarDate, toBusinessCalendarDate } from "@/lib/analytics";
import { toSafeInteger } from "@/lib/scaled-values";
import { getJornadaCashSummary } from "@/lib/jornada-cash";
import { readSavingsBalance } from "@/lib/savings-accounting";
import { decodeSavingsReceipt, encodeSavingsReceipt, goalSavingsTotals, MAX_SAVINGS_AMOUNT, sameSavingsOperation, SAVINGS_OPERATION_TYPES, savingsOperationSchema, savingsReceiptPrefix, savingsCashDelta, type SavingsOperation, type SavingsOperationInput, type SavingsReceipt } from "@/lib/savings-ledger";
import { z } from "zod";

const MAX_MONETARY_AMOUNT = MAX_SAVINGS_AMOUNT;
const roundMoney = toSafeInteger;
function isValidInt4Id(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2_147_483_647;
}
function refreshSavings() {
    revalidatePath("/admin/savings");
    revalidatePath("/admin/jornada");
    revalidatePath("/expenses");
    revalidatePath("/admin/reports");
    revalidatePath("/admin/statistics");
    revalidatePath("/(dashboard)", "layout");
}

export async function getPoolBalance() {
    const session = await auth();
    if (!session?.user || !isAdmin(session.user.role)) return { balance: 0, deposited: 0, withdrawn: 0 };
    const balance = await prisma.$transaction(tx => readSavingsBalance(tx), { isolationLevel: "RepeatableRead" });
    return { balance: balance.balance, deposited: balance.deposited, withdrawn: balance.withdrawn };
}

export async function getSavingsOverview() {
    const session = await auth();
    if (!session?.user) return actionFail("UNAUTHENTICATED" as const);
    if (!isAdmin(session.user.role)) return actionFail("FORBIDDEN" as const);
    try {
        return await prisma.$transaction(async tx => {
            const balance = await readSavingsBalance(tx);
            const jornada = await tx.jornada.findFirst({ where: { status: "OPEN" }, select: { id: true, openingAmountCents: true } });
            const cash = jornada ? (await getJornadaCashSummary(jornada.id, toSafeInteger(jornada.openingAmountCents), tx)).expectedCash : null;
            return actionOk({ ...balance, cash, jornadaId: jornada?.id ?? null });
        }, { isolationLevel: "RepeatableRead" });
    } catch { return actionFail("No se pudieron cargar los saldos de ahorro." as const); }
}
export type SavingsOverview = Extract<Awaited<ReturnType<typeof getSavingsOverview>>, { success: true }>["data"];

export async function getRecentMovements(options: PaginationOptions = {}) {
    const session = await auth();
    if (!session?.user) return actionFail("UNAUTHENTICATED" as const);
    if (!isAdmin(session.user.role)) return actionFail("FORBIDDEN" as const);
    const parsed = createPaginationSchema({ filters: z.object({}).strict(), sortFields: [] }).safeParse(options);
    if (!parsed.success) return actionFail("INVALID_INPUT" as const);
    try {
        return await prisma.$transaction(async tx => {
            const search = `%${escapeListSearch(parsed.data.search)}%`;
            const union = Prisma.sql`
                SELECT 'm:' || id AS id, "amountCents", "balanceDirection"::text AS kind, "operationDetails" AS details, "createdAt"
                FROM savings_movement
                UNION ALL
                SELECT 'c:' || id AS id, ABS("balanceChangeCents"), 'ALLOCATION' AS kind, "operationDetails" AS details, "createdAt"
                FROM savings_goal_movement
                WHERE ("operationDetails" LIKE ${savingsReceiptPrefix("assign") + '%'} OR "operationDetails" LIKE ${savingsReceiptPrefix("release") + '%'})
                `;
            const filtered = parsed.data.search ? Prisma.sql`
                SELECT id, "amountCents", kind, details, "createdAt"
                FROM (
                    SELECT ledger.*, substring(details FROM '^comal-savings-v1/[^/]+/[^/]+/(.*)$')::jsonb AS receipt
                    FROM (${union}) ledger
                ) decoded
                WHERE COALESCE(receipt ->> 'note', details, '') ILIKE ${search}
                    OR COALESCE(receipt ->> 'goalName', '') ILIKE ${search}
            ` : union;
            const [count] = await tx.$queryRaw<Array<{ total: bigint }>>`SELECT COUNT(*) AS total FROM (${filtered}) ledger`;
            const meta = getPaginationMeta(toSafeInteger(count.total), parsed.data);
            const rows = await tx.$queryRaw<Array<{ id: string; amountCents: bigint; kind: string; details: string | null; createdAt: Date }>>`
                SELECT * FROM (${filtered}) ledger ORDER BY "createdAt" DESC, id DESC OFFSET ${getPaginationOffset(meta)} LIMIT ${meta.pageSize}`;
            return actionOk({ ...meta, items: rows.map(row => {
                const receipt = decodeSavingsReceipt(row.details);
                const type = receipt?.type ?? (row.kind === "DEPOSIT" ? "deposit" : "spend");
                const goalName = receipt?.goalName ?? null;
                const bucket = goalName ?? "Ahorro disponible";
                return { id: row.id, amount: toSafeInteger(row.amountCents), type, goalId: receipt?.goalId ?? null, goalName,
                    from: type === "deposit" ? "Caja de la jornada" : type === "assign" ? "Ahorro disponible" : bucket,
                    to: type === "return" ? "Caja de la jornada" : type === "spend" ? "Gasto del ahorro" : type === "release" ? "Ahorro disponible" : bucket,
                    note: receipt?.note ?? row.details ?? "", createdAt: row.createdAt };
            }) });
        }, { isolationLevel: "RepeatableRead" });
    } catch { return actionFail("QUERY_FAILED" as const); }
}

export async function getGoalsWithProgress(options: PaginationOptions<{ status?: string; goalId?: number }> = {}) {
    const session = await auth();
    if (!session?.user) return actionFail("UNAUTHENTICATED" as const);
    if (!isAdmin(session.user.role)) return actionFail("FORBIDDEN" as const);
    const parsed = createPaginationSchema({ filters: z.object({ status: z.enum(["ACTIVE", "inactive", "all", "open"]).optional(), goalId: z.number().int().min(1).max(2147483647).optional() }).strict(), sortFields: [] }).safeParse(options);
    if (!parsed.success) return actionFail("INVALID_INPUT" as const);
    const status = parsed.data.filters.status ?? "ACTIVE";
    const where: Prisma.savings_goalWhereInput = {
        ...(parsed.data.filters.goalId !== undefined ? { id: parsed.data.filters.goalId } : {}),
        ...(status === "all" ? {} : status === "open" ? { fundingStatus: { not: "CANCELLED" } } : status === "inactive" ? { fundingStatus: { in: ["COMPLETED", "CANCELLED"] } } : { fundingStatus: "ACTIVE" }),
        ...(parsed.data.search ? { OR: [{ name: { contains: escapeListSearch(parsed.data.search), mode: "insensitive" } }, { description: { contains: escapeListSearch(parsed.data.search), mode: "insensitive" } }] } : {}),
    };
    try {
        return await prisma.$transaction(async tx => {
            const total = await tx.savings_goal.count({ where });
            const meta = getPaginationMeta(total, parsed.data);
            const goals = await tx.savings_goal.findMany({ where, skip: getPaginationOffset(meta), take: meta.pageSize, orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: { movements: { select: { balanceChangeCents: true, operationDetails: true } } } });
            return actionOk({ ...meta, items: goals.map(goal => {
                const amounts = goalSavingsTotals(goal.movements);
                const targetAmount = toSafeInteger(goal.targetAmountCents);
                return { id: goal.id, name: goal.name, targetAmount, currentAmount: amounts.balance, balance: amounts.balance, spent: amounts.spent,
                    deadline: goal.deadline, fundingStatus: goal.fundingStatus, description: goal.description, createdAt: goal.createdAt,
                    progressPercent: Math.min(100, (amounts.balance + amounts.spent) / targetAmount * 100) };
            }) });
        }, { isolationLevel: "RepeatableRead" });
    } catch { return actionFail("QUERY_FAILED" as const); }
}

async function executeSavingsOperation(operation: SavingsOperation, userId: number): Promise<ActionResult> {
    try {
        const result = await prisma.$transaction(async tx => {
            // All drawer operations acquire the jornada lock before the pool lock.
            const jornada = operation.type === "deposit" || operation.type === "return" ? await lockOpenJornada(tx) : null;
            await acquireSavingsPoolLock(tx);
            const prefixes = SAVINGS_OPERATION_TYPES.map(type => savingsReceiptPrefix(type, operation.requestId));
            const [priorMovement, priorContribution] = await Promise.all([
                tx.savings_movement.findFirst({ where: { OR: prefixes.map(prefix => ({ operationDetails: { startsWith: prefix } })) }, select: { operationDetails: true } }),
                tx.savings_goal_movement.findFirst({ where: { OR: prefixes.map(prefix => ({ operationDetails: { startsWith: prefix } })) }, select: { operationDetails: true } }),
            ]);
            const prior = decodeSavingsReceipt(priorMovement?.operationDetails ?? priorContribution?.operationDetails);
            if (prior) return sameSavingsOperation(prior, operation) ? actionOk() : actionFail("La solicitud ya se usó para otro movimiento.");
            if ((operation.type === "deposit" || operation.type === "return") && !jornada) return actionFail("NO_OPEN_JORNADA");
            const pool = await readSavingsBalance(tx);
            const goal = operation.goalId === null ? null : await tx.savings_goal.findUnique({ where: { id: operation.goalId }, include: { movements: { select: { balanceChangeCents: true, operationDetails: true } } } });
            if (operation.goalId !== null && !goal) return actionFail("Meta no encontrada");
            if (goal?.fundingStatus === "CANCELLED") return actionFail("La meta está cancelada.");
            const goalTotals = goal ? goalSavingsTotals(goal.movements) : null;
            if (goalTotals && goalTotals.balance < 0) throw new Error("INCONSISTENT_GOAL_BALANCE");
            const sourceBalance = operation.type === "assign" || operation.goalId === null ? pool.available : goalTotals!.balance;
            if (operation.type !== "deposit" && operation.amount > sourceBalance) return actionFail("Saldo insuficiente en el ahorro de origen.");
            if (jornada) {
                const row = await tx.jornada.findUniqueOrThrow({ where: { id: jornada.id }, select: { openingAmountCents: true } });
                const cash = await getJornadaCashSummary(jornada.id, toSafeInteger(row.openingAmountCents), tx);
                if (operation.type === "deposit" && operation.amount > cash.expectedCash) return actionFail("Saldo insuficiente en caja.");
                toSafeInteger(BigInt(cash.expectedCash) + BigInt(savingsCashDelta(operation.type, operation.amount)));
            }
            const amountBig = BigInt(operation.amount);
            toSafeInteger(BigInt(pool.deposited) + (operation.type === "deposit" ? amountBig : BigInt(0)));
            toSafeInteger(BigInt(pool.withdrawn) + (operation.type === "spend" || operation.type === "return" ? amountBig : BigInt(0)));
            let expenseId: number | null = null;
            if (operation.type === "spend") {
                await acquireExpenseLedgerLock(tx);
                const allExpenses = await tx.bill.aggregate({ _sum: { amountCents: true } });
                toSafeInteger((allExpenses._sum.amountCents ?? BigInt(0)) + amountBig);
                const expense = await tx.bill.create({ data: {
                    amountCents: amountBig, category: "Ahorros", description: operation.note,
                    date: toBusinessCalendarDate(), registered_by: userId, payment_method: "CASH", jornadaId: null,
                } });
                expenseId = expense.id;
            }
            const receipt: SavingsReceipt = { ...operation, goalName: goal?.name ?? null, expenseId };
            const encoded = encodeSavingsReceipt(receipt);
            if (operation.type !== "assign") {
                await tx.savings_movement.create({ data: { amountCents: amountBig, balanceDirection: operation.type === "deposit" ? "DEPOSIT" : "WITHDRAW", operationDetails: encoded, registered_by: userId, jornadaId: jornada?.id ?? null } });
            }
            if (goal) {
                const delta = operation.type === "deposit" || operation.type === "assign" ? amountBig : -amountBig;
                await tx.savings_goal_movement.create({ data: { goalId: goal.id, balanceChangeCents: delta, operationDetails: encoded } });
                const current = BigInt(goalTotals!.balance) + delta;
                const spent = BigInt(goalTotals!.spent) + (operation.type === "spend" ? amountBig : BigInt(0));
                toSafeInteger(current + spent);
                await tx.savings_goal.update({ where: { id: goal.id }, data: { fundingStatus: current + spent >= goal.targetAmountCents ? "COMPLETED" : "ACTIVE" } });
            }
            // Throwing here rolls back every linked write, including the expense.
            await readSavingsBalance(tx);
            return actionOk();
        }, { maxWait: 10000, timeout: 30000 });
        if (result.success) {
            refreshSavings();
            if (operation.type === "deposit" || operation.type === "return") {
                publishChange(["savings", "jornada.cash"]);
            } else if (operation.type === "spend") {
                publishChange(["savings", "expenses", "analytics"], { actorId: userId });
            } else {
                publishChange(["savings"]);
            }
        }
        return result;
    } catch (error) {
        console.error("Savings operation failed", error);
        return actionFail("No se pudo registrar el movimiento de ahorro.");
    }
}

export async function performSavingsOperation(input: SavingsOperationInput): Promise<ActionResult> {
    const session = await auth();
    if (!session?.user || !isAdmin(session.user.role) || !isValidInt4Id(Number(session.user.id))) return actionFail("PERMISSION DENIED");
    const parsed = savingsOperationSchema.safeParse(input);
    if (!parsed.success) return actionFail("Datos inválidos", { fieldErrors: z.flattenError(parsed.error).fieldErrors });
    return executeSavingsOperation(parsed.data, Number(session.user.id));
}

export async function saveMovement(amount: number, type: "DEPOSIT" | "WITHDRAW", description?: string, requestId: string = randomUUID()): Promise<ActionResult> {
    const session = await auth();
    if (!session?.user || !isValidInt4Id(Number(session.user.id))) return actionFail("PERMISSION DENIED");
    if (!isAdmin(session.user.role) && !(await canCurrentUser("savings.deposit"))) return actionFail("PERMISSION DENIED");
    if (type === "WITHDRAW" && !isAdmin(session.user.role)) return actionFail("FORBIDDEN");
    if (type !== "DEPOSIT" && type !== "WITHDRAW") return actionFail("Tipo de movimiento inválido");
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_MONETARY_AMOUNT) return actionFail("Monto inválido");
    if (description !== undefined && typeof description !== "string") return actionFail("Descripción inválida");
    const parsed = savingsOperationSchema.safeParse({ requestId, type: type === "DEPOSIT" ? "deposit" : "spend", amount, note: description?.trim() || (type === "WITHDRAW" ? "Uso de ahorros" : "") });
    if (!parsed.success) return actionFail("Datos inválidos");
    return executeSavingsOperation(parsed.data, Number(session.user.id));
}

export async function addContribution(goalId: number, amount: number, note?: string, requestId: string = randomUUID()): Promise<ActionResult> {
    const session = await auth();
    if (!session?.user || !isAdmin(session.user.role)) return actionFail("PERMISSION DENIED");
    if (!isValidInt4Id(goalId)) return actionFail("ID de meta inválido");
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_MONETARY_AMOUNT) return actionFail("Monto inválido");
    if (note !== undefined && typeof note !== "string") return actionFail("Nota inválida");
    return performSavingsOperation({ requestId, type: "assign", goalId, amount, note });
}
function parseGoalDeadline(deadline: unknown): Date | null | undefined {
    if (deadline === undefined || deadline === null) return null;

    let normalizedDeadline: Date;
    if (deadline instanceof Date) {
        if (!Number.isFinite(deadline.getTime())) return undefined;
        normalizedDeadline = toBusinessCalendarDate(deadline);
    } else if (typeof deadline === "string") {
        const rawStr = deadline.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(rawStr)) {
            if (!isCalendarDate(rawStr)) return undefined;
            normalizedDeadline = new Date(`${rawStr}T00:00:00.000Z`);
        } else {
            const isoUtcMatch = rawStr.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/);
            if (!isoUtcMatch || !isCalendarDate(isoUtcMatch[1])) return undefined;
            const hour = Number(isoUtcMatch[2]);
            const minute = Number(isoUtcMatch[3]);
            const second = Number(isoUtcMatch[4]);
            if (hour > 23 || minute > 59 || second > 59) return undefined;
            const parsed = new Date(rawStr);
            if (!Number.isFinite(parsed.getTime())) return undefined;
            normalizedDeadline = toBusinessCalendarDate(parsed);
        }
    } else {
        return undefined;
    }

    const deadlineYear = normalizedDeadline.getUTCFullYear();
    if (!Number.isFinite(normalizedDeadline.getTime()) || deadlineYear < 1900 || deadlineYear > 9999) {
        return undefined;
    }
    return normalizedDeadline;
}

export async function saveGoal(data: {
    id?: number;
    name: string;
    targetAmount: number;
    deadline?: Date | null;
    description?: string;
}): Promise<ActionResult> {
    const session = await auth();
    if (!session?.user || !isAdmin(session.user.role)) {
        return actionFail("PERMISSION DENIED");
    }

    if (!data || typeof data !== "object") {
        return actionFail("Datos inválidos");
    }

    const trimmedName = typeof data.name === "string" ? data.name.trim() : "";
    const normalizedTarget = typeof data.targetAmount === "number" && Number.isSafeInteger(data.targetAmount)
        ? roundMoney(data.targetAmount)
        : NaN;
    if (
        !trimmedName ||
        trimmedName.length > 80 ||
        !Number.isFinite(normalizedTarget) ||
        normalizedTarget < 1 ||
        normalizedTarget > MAX_MONETARY_AMOUNT
    ) {
        return actionFail("Datos inválidos");
    }

    const normalizedDeadline = parseGoalDeadline(data.deadline);
    if (normalizedDeadline === undefined) {
        return actionFail("Fecha límite inválida");
    }

    if (data.description !== undefined && data.description !== null && typeof data.description !== "string") {
        return actionFail("Datos inválidos");
    }

    const isUpdate = data.id !== undefined && data.id !== null;
    if (isUpdate && !isValidInt4Id(data.id)) {
        return actionFail("Datos inválidos");
    }

    try {
        const payload = {
            name: trimmedName,
            targetAmountCents: BigInt(normalizedTarget),
            deadline: normalizedDeadline,
            description: data.description?.trim() ? data.description.trim() : null,
        };

        if (isUpdate) {
            const txResult = await prisma.$transaction(async (tx): Promise<ActionResult> => {
                await acquireSavingsPoolLock(tx);
                await tx.$executeRaw`SELECT id FROM savings_goal WHERE id = ${data.id!} FOR UPDATE`;
                const existing = await tx.savings_goal.findUnique({
                    where: { id: data.id! },
                    select: { id: true, fundingStatus: true },
                });
                if (!existing) {
                    return actionFail("Meta no encontrada");
                }
                if (existing.fundingStatus !== "ACTIVE") {
                    return actionFail("Solo se pueden editar metas activas");
                }

                const movements = await tx.savings_goal_movement.findMany({ where: { goalId: data.id! }, select: { balanceChangeCents: true, operationDetails: true } });
                const totals = goalSavingsTotals(movements);
                const currentTotal = toSafeInteger(BigInt(totals.balance) + BigInt(totals.spent));
                const nextStatus = currentTotal >= normalizedTarget ? "COMPLETED" : "ACTIVE";

                await tx.savings_goal.update({
                    where: { id: data.id! },
                    data: {
                        ...payload,
                        fundingStatus: nextStatus,
                    },
                });
                return actionOk();
            });

            if (!txResult.success) {
                return txResult;
            }
        } else {
            await prisma.savings_goal.create({
                data: payload,
            });
        }

        revalidatePath("/admin/savings");
        publishChange(["savings"]);
        return actionOk();
    } catch {
        return actionFail("INTERNAL ERROR");
    }
}

export async function cancelGoal(id: number): Promise<ActionResult> {
    const session = await auth();
    if (!session?.user || !isAdmin(session.user.role) || !isValidInt4Id(Number(session.user.id))) return actionFail("PERMISSION DENIED");
    if (!isValidInt4Id(id)) return actionFail("ID de meta inválido");
    try {
        const result = await prisma.$transaction(async tx => {
            await acquireSavingsPoolLock(tx);
            const goal = await tx.savings_goal.findUnique({ where: { id }, include: { movements: { select: { balanceChangeCents: true, operationDetails: true } } } });
            if (!goal) return actionFail("Meta no encontrada");
            if (goal.fundingStatus !== "ACTIVE") return actionFail("Solo se pueden cancelar metas activas");
            const totals = goalSavingsTotals(goal.movements);
            if (totals.balance > 0) {
                await tx.savings_goal_movement.create({ data: { goalId: id, balanceChangeCents: -BigInt(totals.balance), operationDetails: encodeSavingsReceipt({ requestId: randomUUID(), type: "release", amount: totals.balance, goalId: id, goalName: goal.name, note: "Cancelación de la meta", expenseId: null }) } });
            }
            await tx.savings_goal.update({ where: { id }, data: { fundingStatus: "CANCELLED" } });
            await readSavingsBalance(tx);
            return actionOk();
        });
        if (result.success) {
            refreshSavings();
            publishChange(["savings"]);
        }
        return result;
    } catch { return actionFail("No se pudo cancelar la meta."); }
}
