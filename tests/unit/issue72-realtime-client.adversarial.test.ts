import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let cleanup: (() => void) | undefined;
let client: typeof import("@/lib/realtime/client");
let documentTarget: EventTarget & { visibilityState: string };
let windowTarget: EventTarget;
let streams: ReadableStreamDefaultController<Uint8Array>[];
type Refresh = Parameters<typeof import("@/lib/realtime/client").startRealtimeClient>[0]["onRouteRefresh"];
let refresh: ReturnType<typeof vi.fn<Refresh>>;
let revoked: ReturnType<typeof vi.fn<() => void>>;
const encoder = new TextEncoder();
const instance = "00000000-0000-0000-0000-000000000001";

async function settle() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
async function emit(frame: string, stream = 0) { streams[stream].enqueue(encoder.encode(frame)); await settle(); }
async function flush() { await vi.advanceTimersByTimeAsync(120); }

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  streams = [];
  documentTarget = Object.assign(new EventTarget(), { visibilityState: "visible" });
  windowTarget = new EventTarget();
  vi.stubGlobal("document", documentTarget);
  vi.stubGlobal("window", windowTarget);
  vi.stubGlobal("fetch", vi.fn((_url, options: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      streams.push(controller);
      options.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")));
    } });
    return Promise.resolve(new Response(body));
  }));
  client = await import("@/lib/realtime/client");
  refresh = vi.fn();
  revoked = vi.fn();
});
afterEach(() => { cleanup?.(); cleanup = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

function start() { cleanup = client.startRealtimeClient({ onRouteRefresh: refresh, onAuthRevoked: revoked }); }
async function ready() {
  await emit(`id: ${instance}:0\nevent: ready\ndata: {"instanceId":"${instance}","seq":0,"resync":false}\n\n`);
  await flush();
}

describe("issue72 realtime browser lifecycle", () => {
  it("catches writes between the initial data snapshot and first SSE handshake", async () => {
    start();
    await ready();
    expect(refresh).toHaveBeenCalledWith(null, true);
  });

  it("reconnects and catches up when restored from the browser back-forward cache", async () => {
    start(); await ready(); refresh.mockClear();
    windowTarget.dispatchEvent(new Event("pagehide"));
    await settle();
    const restored = Object.assign(new Event("pageshow"), { persisted: true });
    windowTarget.dispatchEvent(restored);
    await settle(); await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledWith(null, true);
  });

  it("coalesces topics and defers them until an in-flight action completes", async () => {
    start(); await ready(); refresh.mockClear();
    const { trackAction } = await import("@/lib/action-tracker");
    let resolve!: () => void;
    const action = trackAction(new Promise<void>(done => { resolve = done; }));
    const debt = vi.fn();
    const unsubscribe = client.subscribeDebtAccounts(7, debt);
    await emit('event: change\ndata: {"topics":["sales","inventory","unknown"]}\n\n');
    await emit('event: change\ndata: {"topics":["sales"]}\n\n');
    const snapshot = { customerId: 7, accounts: [{ id: 11, saleId: 12, amount: 2500 }] };
    await emit(`event: change\ndata: ${JSON.stringify({ topics: ["debtors"], debtAccounts: snapshot })}\n\n`);
    expect(debt).toHaveBeenCalledExactlyOnceWith(snapshot);
    expect(client.getDebtAccountsSnapshot(7)).toEqual(snapshot);
    await emit('event: change\ndata: {"topics":["debtors"],"debtAccounts":{"customerId":7,"accounts":[{"id":11,"saleId":12,"amount":"bad"}]}}\n\n');
    expect(debt).toHaveBeenCalledTimes(1);
    expect(client.getDebtAccountsSnapshot(7)).toBeUndefined();
    await flush(); expect(refresh).not.toHaveBeenCalled();
    resolve(); await action; await settle();
    expect(refresh).toHaveBeenCalledExactlyOnceWith(["sales", "inventory", "debtors"], false);
    unsubscribe();
  });

  it("keeps idle tabs free of repeated requests and reconnects with the received cursor", async () => {
    start(); await ready();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledOnce();
    streams[0].close(); await settle();
    await vi.advanceTimersByTimeAsync(1200);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetch).mock.calls[1][1]?.headers).toMatchObject({ "Last-Event-ID": `${instance}:0` });
  });

  it("discards a truncated SSE frame instead of acknowledging undelivered changes", async () => {
    start(); await ready();
    await emit(`id: ${instance}:1\n`);
    streams[0].close(); await settle();
    await vi.advanceTimersByTimeAsync(1200);
    expect(vi.mocked(fetch).mock.calls[1][1]?.headers).toMatchObject({ "Last-Event-ID": `${instance}:0` });
  });

  it("stops retries immediately on a revoked session", async () => {
    start(); await ready();
    await emit('event: auth_revoked\ndata: {"reason":"session_revoked"}\n\n');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(revoked).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("holds refreshes while hidden and reconnects once the tab is visible", async () => {
    start(); await ready(); refresh.mockClear();
    documentTarget.visibilityState = "hidden";
    documentTarget.dispatchEvent(new Event("visibilitychange"));
    await emit('event: change\ndata: {"topics":["sales"]}\n\n');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(refresh).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
    documentTarget.visibilityState = "visible";
    documentTarget.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledExactlyOnceWith(null, true);
  });
});
