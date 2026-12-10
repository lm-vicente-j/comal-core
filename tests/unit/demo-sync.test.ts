import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let stop: (() => void) | undefined;
let documentTarget: EventTarget & { visibilityState: string };
const refresh = vi.fn();
const revoked = vi.fn();
const hash = (value: string) => Response.json({ revision: value.repeat(64) });

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  refresh.mockReset(); revoked.mockReset();
  documentTarget = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", documentTarget);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(hash("a"))));
});
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

async function start() {
  const { startRealtimeClient } = await import("@/lib/realtime/client");
  stop = startRealtimeClient({ demo: true, onRouteRefresh: refresh, onAuthRevoked: revoked });
  await vi.advanceTimersByTimeAsync(120);
}

describe("demo synchronization lifecycle", () => {
  it("refreshes on committed revision changes, keeping unchanged polls quiet", async () => {
    await start();
    expect(refresh).toHaveBeenCalledExactlyOnceWith(null, true);
    refresh.mockClear();
    await vi.advanceTimersByTimeAsync(3000);
    expect(refresh).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValueOnce(hash("b"));
    await vi.advanceTimersByTimeAsync(3120);
    expect(refresh).toHaveBeenCalledExactlyOnceWith(null, true);
    expect(vi.mocked(fetch).mock.calls.every(call => call[0] === "/api/demo/sync")).toBe(true);
  });

  it("stops while hidden, catches up when visible and releases timers on unmount", async () => {
    await start();
    documentTarget.visibilityState = "hidden";
    documentTarget.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetch).toHaveBeenCalledOnce();
    documentTarget.visibilityState = "visible";
    documentTarget.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(120);
    expect(fetch).toHaveBeenCalledTimes(2);
    stop?.(); stop = undefined;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("stops retrying when the other device revokes access", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 }));
    await start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(revoked).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
  });
});
