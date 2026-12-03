import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ROLE_PERMISSIONS } from "@/lib/permissions";
import type { AuthorizationContext } from "@/lib/server-permissions";

const db = vi.hoisted(() => ({ permissions: vi.fn(), debts: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: { rolePermission: { findMany: db.permissions }, debtors: { findMany: db.debts } } }));

import { closeAllRealtimeStreams, notifyRolePermissionsChanged, parseCursor, publishChange, publishDebtChange, revokeRealtimeSessions, subscribeRealtime } from "@/lib/realtime/broker";

function listen(role: AuthorizationContext["role"] = "ADMIN", cursor: string | null = null, userId = 1) {
  const frames: string[] = [];
  const close = vi.fn();
  const auth = { userId, role, permissions: { ...DEFAULT_ROLE_PERMISSIONS[role] } };
  const result = subscribeRealtime({ auth, terminalId: `terminal-${userId}`, send: frame => frames.push(frame), close }, cursor);
  expect(result.accepted).toBe(true);
  return { frames, close, auth, result };
}

beforeEach(() => {
  closeAllRealtimeStreams();
  delete (globalThis as { __comalRealtimeBroker?: unknown }).__comalRealtimeBroker;
  db.permissions.mockReset().mockResolvedValue([]);
  db.debts.mockReset().mockResolvedValue([]);
});
afterEach(() => { closeAllRealtimeStreams(); vi.restoreAllMocks(); });

describe("issue72 authenticated realtime broker", () => {
  it("replays authorized topics and coalesces missed changes", async () => {
    const first = listen("STAFF");
    const cursor = first.frames[0].match(/^id: (.+)$/m)![1];
    if (first.result.accepted) first.result.unsubscribe();
    publishChange(["sales", "analytics", "terminals"]);
    publishChange(["sales", "expenses"], { actorId: 2 });
    publishChange(["expenses"], { actorId: 1 });
    const next = listen("STAFF", cursor);
    expect(next.frames).toHaveLength(2);
    expect(next.frames[1]).toContain('"topics":["sales","expenses"]');
    expect(next.frames.join("")).not.toContain('"analytics"');
    let resolve!: (rows: { id: number; saleID: number; amountCents: bigint }[]) => void;
    db.debts.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const original = publishDebtChange(["debtors"], 7);
    const collected = publishDebtChange(["debtors"], 7);
    await Promise.resolve();
    expect(db.debts).toHaveBeenCalledTimes(1);
    resolve([{ id: 11, saleID: 12, amountCents: BigInt(2500) }]);
    await Promise.all([original, collected]);
    expect(next.frames.at(-2)).toContain('"debtAccounts":{"customerId":7,"accounts":[{"id":11,"saleId":12,"amount":2500}]}');
    expect(next.frames.at(-1)).toContain('"debtAccounts":{"customerId":7,"accounts":[]}');
  });

  it("requests resync after cursor eviction, process change, and invalid input", () => {
    const first = listen();
    const cursor = first.frames[0].match(/^id: (.+)$/m)![1];
    for (let i = 0; i < 501; i++) publishChange(["sales"]);
    expect(listen("ADMIN", cursor).frames.join("")).toContain('"reason":"cursor_expired"');
    expect(listen("ADMIN", "00000000-0000-0000-0000-000000000000:0").frames.join("")).toContain('"reason":"instance_changed"');
    for (const invalid of ["-1", "bad:1", cursor.replace(/:\d+$/, ":9007199254740992")]) {
      expect(parseCursor(invalid)).toBeNull();
      expect(listen("ADMIN", invalid).frames.join("")).toContain('"reason":"invalid_cursor"');
    }
  });

  it("does not lose a change published during ready delivery", () => {
    const frames: string[] = [];
    subscribeRealtime({
      auth: { userId: 1, role: "ADMIN", permissions: DEFAULT_ROLE_PERMISSIONS.ADMIN }, terminalId: null, close: vi.fn(),
      send(frame) { frames.push(frame); if (frame.includes("event: ready")) publishChange(["sales"]); },
    }, null);
    expect(frames).toHaveLength(2);
    expect(frames[1]).toContain('"topics":["sales"]');
  });

  it("revokes only matching sessions and sends no subsequent updates", () => {
    const revoked = listen("STAFF", null, 1);
    const retained = listen("STAFF", null, 2);
    revokeRealtimeSessions({ terminalId: "terminal-1" });
    publishChange(["sales"]);
    expect(revoked.close).toHaveBeenCalledOnce();
    expect(revoked.frames.at(-1)).toContain("event: auth_revoked");
    expect(retained.frames.at(-1)).toContain("event: change");
  });

  it("applies persisted permission changes to existing streams", async () => {
    const supervisor = listen("SUPERVISOR");
    db.permissions.mockResolvedValue([{ capability: "reports.operational", enabled: false }]);
    await notifyRolePermissionsChanged("SUPERVISOR");
    supervisor.frames.length = 0;
    publishChange(["analytics", "sales"]);
    expect(supervisor.frames.join("")).not.toContain('"analytics"');
    expect(supervisor.frames.join("")).toContain('"sales"');
  });

  it("does not acknowledge a catch-up cursor before the replay is delivered", () => {
    const first = listen();
    const cursor = first.frames[0].match(/^id: (.+)$/m)![1];
    publishChange(["sales"]);
    const next = listen("ADMIN", cursor);
    expect(next.frames[0]).not.toMatch(/^id: /m);
    expect(next.frames[1]).toMatch(/^id: /m);
    expect(next.frames[1]).toContain("event: change");
    const reset = listen("ADMIN", "bad-cursor");
    expect(reset.frames[0]).not.toMatch(/^id: /m);
    expect(reset.frames[1]).toContain("event: resync");
  });

  it("holds restricted events during a permission reload and filters using fresh permissions", async () => {
    const supervisor = listen("SUPERVISOR");
    let resolve!: (rows: { capability: string; enabled: boolean }[]) => void;
    db.permissions.mockReturnValue(new Promise(done => { resolve = done; }));
    const reload = notifyRolePermissionsChanged("SUPERVISOR");
    supervisor.frames.length = 0;
    publishChange(["analytics", "sales"]);
    expect(supervisor.frames).toHaveLength(0);
    resolve([{ capability: "reports.operational", enabled: false }]);
    await reload;
    expect(supervisor.frames.join("")).not.toContain('"analytics"');
    expect(supervisor.frames.join("")).toContain('"sales"');
  });

  it("closes stale streams if fresh permissions cannot be loaded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const supervisor = listen("SUPERVISOR");
    db.permissions.mockRejectedValue(new Error("database unavailable"));
    await notifyRolePermissionsChanged("SUPERVISOR");
    supervisor.frames.length = 0;
    publishChange(["analytics"]);
    expect(supervisor.close).toHaveBeenCalledOnce();
    expect(supervisor.frames).toHaveLength(0);
  });
});
