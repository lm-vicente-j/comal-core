import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ROLE_PERMISSIONS } from "@/lib/permissions";

const fixture = vi.hoisted(() => ({ auth: vi.fn(), authorization: vi.fn(), deployment: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: { rolePermission: { findMany: vi.fn() } } }));
vi.mock("@/lib/auth", () => ({ auth: fixture.auth }));
vi.mock("@/lib/server-permissions", () => ({ getCurrentAuthorization: fixture.authorization }));
vi.mock("@/lib/deployment-response", () => ({ deploymentResponse: fixture.deployment }));
vi.mock("@/app/auth.config", () => ({ AUTH_SESSION_MAX_AGE: 8 * 60 * 60 }));

import { GET } from "@/app/api/events/route";
import { closeAllRealtimeStreams, publishChange, revokeRealtimeSessions } from "@/lib/realtime/broker";

const authz = () => ({ userId: 1, role: "STAFF" as const, permissions: { ...DEFAULT_ROLE_PERMISSIONS.STAFF } });
const request = (signal?: AbortSignal) => new NextRequest("http://localhost/api/events", { signal });

beforeEach(() => {
  vi.useFakeTimers();
  closeAllRealtimeStreams();
  delete (globalThis as { __comalRealtimeBroker?: unknown }).__comalRealtimeBroker;
  fixture.auth.mockReset().mockResolvedValue({ user: { id: "1", terminalId: "terminal-1", authenticatedAt: Date.now() } });
  fixture.authorization.mockReset().mockResolvedValue(authz());
  fixture.deployment.mockReset().mockResolvedValue(null);
});
afterEach(() => { closeAllRealtimeStreams(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("issue72 SSE route lifecycle", () => {
  it("rejects unauthenticated and expired sessions before streaming", async () => {
    fixture.authorization.mockResolvedValue(null);
    expect((await GET(request())).status).toBe(401);
    fixture.authorization.mockResolvedValue(authz());
    fixture.auth.mockResolvedValue({ user: { authenticatedAt: Date.now() - 8 * 60 * 60 * 1000 } });
    expect((await GET(request())).status).toBe(401);
  });

  it("emits keepalives without database queries and cleans timers after abort", async () => {
    const abort = new AbortController();
    const response = await GET(request(abort.signal));
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader = response.body!.getReader();
    await reader.read();
    await vi.advanceTimersByTimeAsync(25_000);
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(": keepalive\n\n");
    expect(fixture.authorization).toHaveBeenCalledOnce();
    expect(fixture.auth).toHaveBeenCalledOnce();
    abort.abort();
    expect((await reader.read()).done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("expires active streams at their original session deadline", async () => {
    fixture.auth.mockResolvedValue({ user: { authenticatedAt: Date.now() - 8 * 60 * 60 * 1000 + 100 } });
    const response = await GET(request());
    const reader = response.body!.getReader();
    await reader.read();
    await vi.advanceTimersByTimeAsync(100);
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('"reason":"session_expired"');
    expect((await reader.read()).done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects authorization that was revoked before stream registration", async () => {
    let resolve!: (value: ReturnType<typeof authz>) => void;
    fixture.authorization.mockReturnValue(new Promise(done => { resolve = done; }));
    const response = GET(request());
    for (let i = 0; i < 5; i++) await Promise.resolve();
    revokeRealtimeSessions({ userId: 1 });
    resolve(authz());
    expect((await response).status).toBe(503);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("disconnects a slow consumer instead of growing an unbounded stream queue", async () => {
    const response = await GET(request());
    for (let i = 0; i < 2000; i++) publishChange(["sales"]);
    const reader = response.body!.getReader();
    let frames = 0;
    // A bounded stream has closed before 2000 changes can accumulate.
    for (let i = 0; i < 2002; i++) {
      const result = await reader.read();
      if (result.done) break;
      frames++;
      if (frames >= 2001) break;
    }
    expect(frames).toBeLessThan(1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses the query cursor when Last-Event-ID is empty", async () => {
    const first = await GET(request());
    const initial = new TextDecoder().decode((await first.body!.getReader().read()).value);
    const cursor = initial.match(/^id: (.+)$/m)![1];
    publishChange(["sales"]);
    const next = await GET(new NextRequest(`http://localhost/api/events?lastEventId=${cursor}`, { headers: { "Last-Event-ID": "" } }));
    const reader = next.body!.getReader();
    const ready = new TextDecoder().decode((await reader.read()).value);
    // A catch-up must follow ready; the ready frame cannot acknowledge it.
    expect(ready).not.toMatch(/^id: /m);
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('"topics":["sales"]');
  });
});
