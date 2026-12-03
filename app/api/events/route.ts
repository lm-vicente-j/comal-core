import { NextResponse, type NextRequest } from "next/server";
import { AUTH_SESSION_MAX_AGE } from "@/app/auth.config";
import { auth } from "@/lib/auth";
import { deploymentResponse } from "@/lib/deployment-response";
import {
  canAcceptRealtimeSubscriber,
  formatSseEvent,
  getRealtimeAuthorizationRevision,
  subscribeRealtime,
} from "@/lib/realtime/broker";
import type { RealtimeAuthRevokedPayload } from "@/lib/realtime/topics";
import { getCurrentAuthorization } from "@/lib/server-permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEEPALIVE_INTERVAL_MS = 25_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
const MAX_QUEUED_BYTES = 64 * 1024;

export async function GET(request: NextRequest) {
  const unavailable = await deploymentResponse(request);
  if (unavailable) return unavailable;

  const authorizationRevision = getRealtimeAuthorizationRevision();
  const [authorization, session] = await Promise.all([
    getCurrentAuthorization(),
    auth(),
  ]);

  if (authorizationRevision !== getRealtimeAuthorizationRevision()) {
    return NextResponse.json(
      { error: "AUTHORIZATION_CHANGED" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!authorization || !session?.user) {
    return NextResponse.json(
      { error: "UNAUTHENTICATED" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const authenticatedAt = session.user.authenticatedAt || Date.now();
  const remainingMs = authenticatedAt + AUTH_SESSION_MAX_AGE * 1000 - Date.now();
  if (remainingMs <= 0) {
    return NextResponse.json(
      { error: "UNAUTHENTICATED" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!canAcceptRealtimeSubscriber()) {
    return NextResponse.json(
      { error: "REALTIME_CAPACITY_EXCEEDED" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const lastEventId =
    request.headers.get("last-event-id")
    || request.nextUrl.searchParams.get("lastEventId");
  const terminalId = session.user.terminalId ?? null;
  const encoder = new TextEncoder();

  let cleanupRef: (() => void) | undefined;
  let rejectedCapacity = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let keepaliveTimer: ReturnType<typeof setInterval> | undefined;
      let expiryTimer: ReturnType<typeof setTimeout> | undefined;
      let unsubscribe: (() => void) | undefined;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = undefined;
        }
        if (expiryTimer) {
          clearTimeout(expiryTimer);
          expiryTimer = undefined;
        }
        request.signal.removeEventListener("abort", cleanup);
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = undefined;
        }
        try {
          controller.close();
        } catch {
          // Stream may already be closed by the runtime or consumer abort.
        }
      };
      cleanupRef = cleanup;

      const send = (frame: string) => {
        if (closed) throw new Error("SSE stream closed");
        try {
          const bytes = encoder.encode(frame);
          if (controller.desiredSize === null || controller.desiredSize < bytes.byteLength) {
            throw new Error("SSE slow consumer");
          }
          controller.enqueue(bytes);
        } catch (error) {
          cleanup();
          throw error;
        }
      };

      const subscription = subscribeRealtime(
        { auth: authorization, terminalId, send, close: cleanup },
        lastEventId,
      );

      if (!subscription.accepted) {
        rejectedCapacity = true;
        cleanup();
        return;
      }

      unsubscribe = subscription.unsubscribe;
      if (closed) {
        unsubscribe();
        return;
      }

      keepaliveTimer = setInterval(() => {
        try { send(": keepalive\n\n"); } catch { cleanup(); }
      }, KEEPALIVE_INTERVAL_MS);

      expiryTimer = setTimeout(() => {
        const payload: RealtimeAuthRevokedPayload = {
          reason: "session_expired",
          ts: Date.now(),
        };
        try { send(formatSseEvent("auth_revoked", payload)); } catch { /* Transport already closed. */ }
        cleanup();
      }, Math.min(remainingMs, MAX_TIMEOUT_MS));

      if (request.signal.aborted) {
        cleanup();
        return;
      }
      request.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      cleanupRef?.();
    },
  }, { highWaterMark: MAX_QUEUED_BYTES, size: (chunk) => chunk.byteLength });

  if (rejectedCapacity) {
    return NextResponse.json(
      { error: "REALTIME_CAPACITY_EXCEEDED" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
