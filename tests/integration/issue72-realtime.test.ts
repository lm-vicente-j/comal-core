import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", async () => ({ auth: (await import("../helpers/database")).authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import prisma from "@/lib/prisma";
import { loginAs, makeCashCountInput, resetDb, seedBase } from "../helpers/database";
import { saveCustomer } from "@/lib/actions/customers";
import { openJornada } from "@/lib/actions/jornada";
import { closeAllRealtimeStreams, subscribeRealtime } from "@/lib/realtime/broker";
import { DEFAULT_ROLE_PERMISSIONS } from "@/lib/permissions";

let frames: string[];
beforeEach(async () => {
  await resetDb(); await seedBase(); loginAs("ADMIN");
  frames = [];
  subscribeRealtime({
    auth: { userId: 1, role: "ADMIN", permissions: DEFAULT_ROLE_PERMISSIONS.ADMIN }, terminalId: null,
    send: frame => frames.push(frame), close: () => {},
  }, null);
  frames.length = 0;
});
afterEach(() => { closeAllRealtimeStreams(); vi.restoreAllMocks(); });

describe("issue72 post-commit publications", () => {
  it("publishes only the affected domain after a persisted customer mutation", async () => {
    expect(await saveCustomer({ customerName: "SSE Customer", phone: "" })).toMatchObject({ success: true });
    expect(await prisma.customer.findFirst({ where: { customerName: "SSE Customer" } })).not.toBeNull();
    expect(frames).toHaveLength(1);
    expect(frames[0]).toContain('"topics":["customers"]');
    frames.length = 0;
    expect(await saveCustomer({ customerName: "a" })).toMatchObject({ success: false });
    expect(frames).toHaveLength(0);
  });

  it("emits nothing when a transaction callback succeeds but its commit fails", async () => {
    await prisma.jornada.deleteMany();
    const transaction = prisma.$transaction.bind(prisma);
    // Simulate a database commit-time failure after all writes in the callback.
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (callback: (tx: unknown) => Promise<unknown>) =>
      transaction(async tx => { await callback(tx); throw new Error("commit rejected"); })) as unknown as typeof prisma.$transaction);
    expect(await openJornada(makeCashCountInput(10000))).toMatchObject({ success: false });
    expect(await prisma.jornada.count()).toBe(0);
    expect(frames).toHaveLength(0);
  });

  it("notifies shift status and cash only after the shift is committed", async () => {
    await prisma.jornada.deleteMany();
    expect(await openJornada(makeCashCountInput(10000))).toMatchObject({ success: true });
    expect(await prisma.jornada.count({ where: { status: "OPEN" } })).toBe(1);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toContain('"topics":["jornada.status","jornada.cash"]');
  });
});
