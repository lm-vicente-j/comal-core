import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/lib/auth", async () => ({ auth: (await import("../helpers/database")).authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import prisma from "@/lib/prisma";
import { addContribution, getRecentMovements, performSavingsOperation } from "@/lib/actions/savings";
import { getExpenses, saveExpense } from "@/lib/actions/expenses";
import { getActiveJornadaWithStats, getCashCountHistory, recordCashCount } from "@/lib/actions/jornada";
import { deferred } from "../helpers/concurrency";
import { loginAs, makeCashCountInput, resetDb, seedBase } from "../helpers/database";

let adminId: number;
beforeEach(async () => {
    await resetDb();
    const { admin } = await seedBase();
    adminId = admin.id;
    loginAs("ADMIN", adminId);
});

it("rejects notes that cannot be decoded as PostgreSQL text without poisoning history searches", async () => {
    for (const note of ["A\u0000B", "A\ud800B", "A\udfffB"]) {
        expect.soft(await performSavingsOperation({ requestId: randomUUID(), type: "deposit", amount: 100, note })).toMatchObject({ success: false });
    }
    expect.soft(await prisma.savings_movement.count()).toBe(0);
    expect(await getRecentMovements({ search: "A" })).toMatchObject({ success: true });
    expect(await performSavingsOperation({ requestId: randomUUID(), type: "deposit", amount: 100, note: "Equipo 🧰" })).toMatchObject({ success: true });
    expect(await getRecentMovements({ search: "🧰" })).toMatchObject({ success: true, data: { total: 1 } });
});

it("keeps the expense aggregate within safe cents when savings and drawer expenses race", async () => {
    expect(await performSavingsOperation({ requestId: randomUUID(), type: "deposit", amount: 200 })).toMatchObject({ success: true });
    await prisma.bill.create({ data: { amountCents: BigInt(Number.MAX_SAFE_INTEGER) - BigInt(150), category: "Limit", date: new Date(), registered_by: adminId, payment_method: "TRANSFER", jornadaId: null } });
    const acquired = deferred();
    const release = deferred();
    const blocker = prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${adminId} FOR UPDATE`;
        acquired.resolve();
        await release.promise;
    }, { timeout: 15000 });
    await Promise.race([acquired.promise, blocker.then(() => { throw new Error("Blocker ended early"); })]);
    const actions = [
        performSavingsOperation({ requestId: randomUUID(), type: "spend", amount: 100, note: "Savings race" }),
        saveExpense({ amount: 100, category: "Race", description: "Drawer race", date: new Date(), payment_method: "CASH" }),
    ];
    for (const action of actions) void action.catch(() => {});
    try {
        let waiters = 0;
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
            const [row] = await prisma.$queryRaw<Array<{ n: number }>>`
                SELECT count(*)::int AS n FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'
                    AND (query ILIKE '%INSERT INTO%bill%' OR EXISTS (
                        SELECT 1 FROM pg_locks locks WHERE locks.pid = pg_stat_activity.pid
                            AND locks.locktype = 'advisory' AND NOT locks.granted
                            AND locks.classid = 290003::oid AND locks.objid = 0::oid
                    ))
            `;
            waiters = row.n;
            if (waiters >= 2) break;
            await delay(10);
        }
        expect(waiters, "both expense writers must reach the insert or the shared ledger lock").toBe(2);
        release.resolve();
        const results = await Promise.all(actions);
        const total = await prisma.bill.aggregate({ _sum: { amountCents: true } });
        expect.soft(total._sum.amountCents!).toBeLessThanOrEqual(BigInt(Number.MAX_SAFE_INTEGER));
        expect(results.filter(result => result.success)).toHaveLength(1);
    } finally {
        release.resolve();
        await Promise.allSettled(actions);
        await blocker;
    }
});

it("redacts returned savings from supervisor jornada responses", async () => {
    expect(await performSavingsOperation({ requestId: randomUUID(), type: "deposit", amount: 20000 })).toMatchObject({ success: true });
    expect(await performSavingsOperation({ requestId: randomUUID(), type: "return", amount: 7000 })).toMatchObject({ success: true });
    const jornada = await prisma.jornada.findFirstOrThrow({ where: { status: "OPEN" } });
    expect(await recordCashCount(jornada.id, makeCashCountInput(37000))).toMatchObject({ success: true });
    const supervisor = await prisma.users.create({ data: { name: "Savings Supervisor", role: "SUPERVISOR", active: true } });
    loginAs("SUPERVISOR", supervisor.id);
    const active = await getActiveJornadaWithStats();
    expect(active).toHaveProperty("stats");
    if (!active || !("stats" in active) || !active.stats) throw new Error("Expected an active jornada");
    expect(active.stats.savingsOut).toBe(0);
    expect(active.stats.savingsIn).toBe(0);
    const history = await getCashCountHistory({ jornadaId: jornada.id });
    expect(history.success).toBe(true);
    if (!history.success) throw new Error(history.error);
    expect(history.data.items[0].cashSummary).toMatchObject({ savingsOut: 0, savingsIn: 0 });
});

it("does not publish a private goal name through delegated expense reports", async () => {
    const goal = await prisma.savings_goal.create({ data: { name: "Private owner goal S46", targetAmountCents: 20000 } });
    expect(await performSavingsOperation({ requestId: randomUUID(), type: "deposit", goalId: goal.id, amount: 10000 })).toMatchObject({ success: true });
    expect(await performSavingsOperation({ requestId: randomUUID(), type: "spend", goalId: goal.id, amount: 1000, note: "Compra de equipo" })).toMatchObject({ success: true });
    const supervisor = await prisma.users.create({ data: { name: "Expense Supervisor", role: "SUPERVISOR", active: true } });
    loginAs("SUPERVISOR", supervisor.id);
    const report = await getExpenses();
    expect(report.success).toBe(true);
    if (!report.success) throw new Error(report.error);
    expect(report.data.items).toHaveLength(1);
    expect(report.data.items[0].description).toContain("Compra de equipo");
    expect(report.data.items[0].description).not.toContain(goal.name);
});

it("honors a caller-provided retry ID on the contribution action", async () => {
    const goal = await prisma.savings_goal.create({ data: { name: "Retry allocation", targetAmountCents: 30000 } });
    expect(await performSavingsOperation({ requestId: randomUUID(), type: "deposit", amount: 20000 })).toMatchObject({ success: true });
    const requestId = randomUUID();
    expect(await addContribution(goal.id, 10000, "Stable retry", requestId)).toMatchObject({ success: true });
    expect(await addContribution(goal.id, 10000, "Stable retry", requestId)).toMatchObject({ success: true });
    expect(await prisma.savings_goal_movement.count()).toBe(1);
    const [movement] = await prisma.savings_goal_movement.findMany();
    expect(movement.balanceChangeCents).toBe(BigInt(10000));
});

it("searches displayed notes and goal names containing quotes, backslashes and SQL wildcards", async () => {
    const name = 'Meta "Horno" \\ cocina';
    const goal = await prisma.savings_goal.create({ data: { name, targetAmountCents: 20000 } });
    const notes = ['Compra "Horno"', 'Revisión \\ equipo', 'Porcentaje 100% y _guion_'];
    for (const note of notes) expect(await performSavingsOperation({ requestId: randomUUID(), type: "deposit", goalId: goal.id, amount: 1000, note })).toMatchObject({ success: true });
    for (const note of notes) {
        const page = await getRecentMovements({ search: note });
        expect(page.success).toBe(true);
        if (!page.success) throw new Error(page.error);
        expect.soft(page.data.total, note).toBe(1);
        expect.soft(page.data.items[0]?.note).toBe(note);
    }
    const byGoal = await getRecentMovements({ search: name });
    expect(byGoal.success).toBe(true);
    if (!byGoal.success) throw new Error(byGoal.error);
    expect(byGoal.data.total).toBe(3);
});
