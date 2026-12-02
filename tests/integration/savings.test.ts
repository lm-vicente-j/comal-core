import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/auth", async () => ({ auth: (await import("../helpers/database")).authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { orderedJornadaActions, orderedSavingsActions } from "../helpers/concurrency";
import prisma from "@/lib/prisma";
import { addContribution, cancelGoal, getGoalsWithProgress, getPoolBalance, getRecentMovements, getSavingsOverview, performSavingsOperation, saveGoal, saveMovement } from "@/lib/actions/savings";
import { decodeSavingsReceipt, type SavingsOperationInput } from "@/lib/savings-ledger";
import { getExpenses } from "@/lib/actions/expenses";
import { closeJornada } from "@/lib/actions/jornada";
import { getJornadaCashSummary } from "@/lib/jornada-cash";
import { actionData, loginAs, logout, makeCashCountInput, resetDb, seedBase } from "../helpers/database";

let adminId: number;
let jornadaId: number;
const operate = (type: SavingsOperationInput["type"], amount: number, goalId: number | null = null, note = "Savings test") => performSavingsOperation({ requestId: randomUUID(), type, amount, goalId, note });
async function goal(targetAmount = 40000) {
    expect(await saveGoal({ name: "Horno", targetAmount })).toMatchObject({ success: true });
    return prisma.savings_goal.findFirstOrThrow({ where: { name: "Horno" }, orderBy: { id: "desc" } });
}
async function overview() { return actionData(await getSavingsOverview()); }
async function cash() { return (await getJornadaCashSummary(jornadaId, 50000)).expectedCash; }

beforeEach(async () => {
    await resetDb();
    const base = await seedBase();
    adminId = base.admin.id;
    jornadaId = base.jornada.id;
    loginAs("ADMIN", adminId);
});

describe("integrated savings", () => {
    it("keeps owner balances private and rejects unauthorized operations", async () => {
        logout();
        expect(await getSavingsOverview()).toMatchObject({ success: false, error: "UNAUTHENTICATED" });
        expect(await operate("deposit", 1000)).toMatchObject({ success: false });
        for (const role of ["SUPERVISOR", "STAFF"] as const) {
            loginAs(role, adminId);
            expect(await getSavingsOverview()).toMatchObject({ success: false, error: "FORBIDDEN" });
            expect(await getRecentMovements()).toMatchObject({ success: false, error: "FORBIDDEN" });
            expect(await getGoalsWithProgress()).toMatchObject({ success: false, error: "FORBIDDEN" });
            expect(await operate("return", 1)).toMatchObject({ success: false });
            expect(await getPoolBalance()).toEqual({ balance: 0, deposited: 0, withdrawn: 0 });
        }
        expect(await prisma.savings_movement.count()).toBe(0);
    });

    it("moves drawer cash directly into a goal atomically", async () => {
        const target = await goal();
        expect(await operate("deposit", 20000, target.id)).toMatchObject({ success: true });
        expect(await overview()).toMatchObject({ balance: 20000, reserved: 20000, available: 0, cash: 30000 });
        const movement = await prisma.savings_movement.findFirstOrThrow();
        expect(movement).toMatchObject({ amountCents: BigInt(20000), balanceDirection: "DEPOSIT", jornadaId, registered_by: adminId });
        expect(decodeSavingsReceipt(movement.operationDetails)).toMatchObject({ type: "deposit", goalId: target.id });
        expect(await prisma.savings_goal_movement.count()).toBe(1);
        expect(await prisma.bill.count()).toBe(0);
    });

    it("allocates existing savings without changing the pool or drawer", async () => {
        const target = await goal();
        expect(await operate("deposit", 30000)).toMatchObject({ success: true });
        expect(await addContribution(target.id, 10000, "Reserva del horno")).toMatchObject({ success: true });
        expect(await overview()).toMatchObject({ balance: 30000, reserved: 10000, available: 20000, cash: 20000 });
        expect(await prisma.savings_movement.count()).toBe(1);
        expect(await addContribution(target.id, 20001)).toMatchObject({ success: false });
        expect(await prisma.savings_goal_movement.count()).toBe(1);
    });

    it.each([false, true])("spends savings and records one expense without another drawer deduction (goal=%s)", async toGoal => {
        const target = await goal();
        const goalId = toGoal ? target.id : null;
        expect(await operate("deposit", 20000, goalId)).toMatchObject({ success: true });
        expect(await operate("spend", 5000, goalId, "Compra de equipo")).toMatchObject({ success: true });
        expect(await cash()).toBe(30000);
        expect(await overview()).toMatchObject({ balance: 15000, reserved: toGoal ? 15000 : 0, available: toGoal ? 0 : 15000 });
        const expense = await prisma.bill.findFirstOrThrow();
        expect(expense).toMatchObject({ amountCents: BigInt(5000), payment_method: "CASH", jornadaId: null, category: "Ahorros" });
        expect(expense.description).toContain("Compra de equipo");
        if (toGoal) expect(actionData(await getGoalsWithProgress()).items[0]).toMatchObject({ balance: 15000, spent: 5000, progressPercent: 50 });
    });

    it.each([false, true])("returns saved money to the receiving drawer without an expense (goal=%s)", async toGoal => {
        const target = await goal();
        const goalId = toGoal ? target.id : null;
        expect(await operate("deposit", 20000, goalId)).toMatchObject({ success: true });
        expect(await operate("return", 7000, goalId)).toMatchObject({ success: true });
        expect(await overview()).toMatchObject({ balance: 13000, cash: 37000 });
        expect(await prisma.bill.count()).toBe(0);
        expect(await getJornadaCashSummary(jornadaId, 50000)).toMatchObject({ savingsOut: 20000, savingsIn: 7000, expectedCash: 37000 });
    });

    it("includes savings-funded expenses in reporting and freezes returned cash in the closing count", async () => {
        const target = await goal();
        expect(await operate("deposit", 20000, target.id)).toMatchObject({ success: true });
        expect(await operate("spend", 5000, target.id, "Equipo para cocina")).toMatchObject({ success: true });
        expect(await operate("return", 5000, target.id)).toMatchObject({ success: true });
        expect(actionData(await getExpenses()).summary.totalAmount).toBe(5000);
        expect(await closeJornada(jornadaId, makeCashCountInput(35000))).toMatchObject({ success: true });
        const count = await prisma.cash_count.findFirstOrThrow({ where: { jornadaId, type: "CLOSING" } });
        expect(count.expectedAmountCents).toBe(BigInt(35000));
        expect(count.cashSummary).toMatchObject({ savingsOut: 20000, savingsIn: 5000, cashBills: 0 });
    });

    it("returns funds to a later jornada without rewriting the original drawer", async () => {
        expect(await operate("deposit", 20000)).toMatchObject({ success: true });
        await prisma.jornada.update({ where: { id: jornadaId }, data: { status: "CLOSED" } });
        const next = await prisma.jornada.create({ data: { openingAmountCents: 10000, status: "OPEN", openedBy: adminId } });
        expect(await operate("return", 5000)).toMatchObject({ success: true });
        expect(await cash()).toBe(30000);
        expect((await getJornadaCashSummary(next.id, 10000)).expectedCash).toBe(15000);
    });

    it("requires an open drawer for cash transfers but permits allocation and spending without one", async () => {
        const target = await goal();
        expect(await operate("deposit", 30000)).toMatchObject({ success: true });
        await prisma.jornada.update({ where: { id: jornadaId }, data: { status: "CLOSED" } });
        expect(await operate("deposit", 1000)).toMatchObject({ success: false, error: "NO_OPEN_JORNADA" });
        expect(await operate("return", 1000)).toMatchObject({ success: false, error: "NO_OPEN_JORNADA" });
        expect(await operate("assign", 10000, target.id)).toMatchObject({ success: true });
        expect(await operate("spend", 5000, target.id)).toMatchObject({ success: true });
        expect(await overview()).toMatchObject({ balance: 25000, reserved: 5000, available: 20000, cash: null });
    });

    it("rejects overdrafts, missing goals and spending without a purpose without partial writes", async () => {
        expect(await operate("deposit", 50001)).toMatchObject({ success: false });
        expect(await operate("deposit", 1000, 2147483647)).toMatchObject({ success: false });
        expect(await operate("spend", 1000, null, " ")).toMatchObject({ success: false });
        expect(await prisma.savings_movement.count()).toBe(0);
        expect(await prisma.savings_goal_movement.count()).toBe(0);
        expect(await prisma.bill.count()).toBe(0);
    });

    it("deduplicates concurrent retries and rejects reuse of a request for changed data", async () => {
        const request = { requestId: randomUUID(), type: "deposit" as const, amount: 10000, goalId: null, note: "Idempotent" };
        const results = await Promise.all([performSavingsOperation(request), performSavingsOperation(request)]);
        expect(results.every(result => result.success)).toBe(true);
        expect(await prisma.savings_movement.count()).toBe(1);
        expect(await performSavingsOperation({ ...request, requestId: request.requestId.toUpperCase() })).toMatchObject({ success: true });
        expect(await prisma.savings_movement.count()).toBe(1);
        expect(await performSavingsOperation({ ...request, amount: 10001 })).toMatchObject({ success: false });
        await prisma.jornada.update({ where: { id: jornadaId }, data: { status: "CLOSED" } });
        expect(await performSavingsOperation(request)).toMatchObject({ success: true });
        expect(await prisma.savings_movement.count()).toBe(1);
    });

    it("deduplicates internal allocations and expense creation", async () => {
        const target = await goal();
        expect(await operate("deposit", 20000)).toMatchObject({ success: true });
        const request = { requestId: randomUUID(), type: "assign" as const, amount: 10000, goalId: target.id, note: "" };
        expect(await performSavingsOperation(request)).toMatchObject({ success: true });
        expect(await performSavingsOperation(request)).toMatchObject({ success: true });
        const spend = { ...request, requestId: randomUUID(), type: "spend" as const, amount: 5000, note: "Gasto de meta" };
        expect(await performSavingsOperation(spend)).toMatchObject({ success: true });
        expect(await performSavingsOperation(spend)).toMatchObject({ success: true });
        expect(await prisma.bill.count()).toBe(1);
        expect(await prisma.savings_goal_movement.count()).toBe(2);
    });

    it("serializes competing allocations and withdrawals against the same saved money", async () => {
        const target = await goal();
        expect(await operate("deposit", 30000)).toMatchObject({ success: true });
        const allocations = await orderedSavingsActions([() => operate("assign", 20000, target.id), () => operate("assign", 20000, target.id)]);
        expect(allocations.filter(result => result.success)).toHaveLength(1);
        const withdrawals = await orderedSavingsActions([() => operate("spend", 15000, target.id), () => operate("return", 15000, target.id)]);
        expect(withdrawals.filter(result => result.success)).toHaveLength(1);
        const result = await overview();
        expect(result.available).toBe(10000);
        expect(result.reserved).toBe(5000);
        expect(result.balance).toBe(15000);
    });

    it("queues competing drawer deposits and commits only the funded transfer", async () => {
        const results = await orderedJornadaActions(jornadaId, [() => operate("deposit", 40000), () => operate("deposit", 40000)]);
        expect(results.filter(result => (result as { success: boolean }).success)).toHaveLength(1);
        expect(await overview()).toMatchObject({ balance: 40000, available: 40000, cash: 10000 });
    });

    it("cancels an active goal by releasing its reservation into available savings", async () => {
        const target = await goal();
        expect(await operate("deposit", 10000, target.id)).toMatchObject({ success: true });
        expect(await cancelGoal(target.id)).toMatchObject({ success: true });
        expect(await overview()).toMatchObject({ available: 10000, reserved: 0, balance: 10000, cash: 40000 });
        expect(await operate("assign", 1, target.id)).toMatchObject({ success: false });
        expect(await prisma.savings_movement.count()).toBe(1);
    });

    it("paginates the combined history without repeating linked goal contributions", async () => {
        const target = await goal();
        expect(await operate("deposit", 20000, target.id)).toMatchObject({ success: true });
        expect(await operate("deposit", 10000)).toMatchObject({ success: true });
        expect(await operate("assign", 5000, target.id)).toMatchObject({ success: true });
        expect(await operate("spend", 1000, target.id)).toMatchObject({ success: true });
        const first = actionData(await getRecentMovements({ pageSize: 2 }));
        const second = actionData(await getRecentMovements({ pageSize: 2, page: 2 }));
        expect(first.total).toBe(4);
        expect(new Set([...first.items, ...second.items].map(item => item.id)).size).toBe(4);
        expect([...first.items, ...second.items].every(item => !("userName" in item))).toBe(true);
    });

    it("rolls back a linked withdrawal if the expense total would overflow", async () => {
        expect(await operate("deposit", 10000)).toMatchObject({ success: true });
        await prisma.bill.create({ data: { amountCents: BigInt(Number.MAX_SAFE_INTEGER), category: "Limit", date: new Date(), registered_by: adminId, payment_method: "TRANSFER" } });
        expect(await operate("spend", 1)).toMatchObject({ success: false });
        expect(await prisma.savings_movement.count()).toBe(1);
        expect(await prisma.bill.count()).toBe(1);
        expect((await overview()).balance).toBe(10000);
    });

    it("keeps the compatibility deposit endpoint funded and enforces source reserves on withdrawals", async () => {
        const target = await goal();
        expect(await saveMovement(20000, "DEPOSIT", "Savings")).toMatchObject({ success: true });
        expect(await addContribution(target.id, 20000)).toMatchObject({ success: true });
        expect(await saveMovement(1, "WITHDRAW", "Cannot consume reserved funds")).toMatchObject({ success: false });
    });
});
