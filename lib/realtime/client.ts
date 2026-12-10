"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { hasPendingActions, subscribeActionsIdle } from "@/lib/action-tracker";
import { isRealtimeTopic, type RealtimeTopic, type RealtimeDebtAccounts } from "./topics";

const COALESCE_WINDOW_MS = 120;
const HIDDEN_DISCONNECT_DELAY_MS = 10_000;
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000] as const;

type RouteRefreshHandler = (topics: readonly RealtimeTopic[] | null, isResync: boolean) => void;
type AuthRevokedHandler = () => void;

const topicRevisions = new Map<RealtimeTopic, number>();
const topicListeners = new Map<RealtimeTopic, Set<() => void>>();
const resyncListeners = new Set<() => void>();
let resyncRevision = 0;

const pendingTopics = new Set<RealtimeTopic>();
let pendingFullResync = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let activeRouteRefresh: RouteRefreshHandler | null = null;
const debtSnapshots = new Map<number, RealtimeDebtAccounts>();
const debtListeners = new Map<number, Set<(snapshot: RealtimeDebtAccounts) => void>>();

function parseDebtSnapshot(value: unknown): RealtimeDebtAccounts | null {
  if (!value || typeof value !== "object") return null;
  const snapshot = value as Partial<RealtimeDebtAccounts>;
  if (!Number.isSafeInteger(snapshot.customerId) || Number(snapshot.customerId) <= 0
    || !Array.isArray(snapshot.accounts) || snapshot.accounts.length > 200) return null;
  if (!snapshot.accounts.every(item => item && typeof item === "object"
    && Number.isSafeInteger(item.id) && item.id > 0
    && Number.isSafeInteger(item.saleId) && item.saleId > 0
    && Number.isSafeInteger(item.amount) && item.amount >= 0)) return null;
  if (new Set(snapshot.accounts.map(item => item.saleId)).size !== snapshot.accounts.length) return null;
  return snapshot as RealtimeDebtAccounts;
}

export function getDebtAccountsSnapshot(customerId: number): RealtimeDebtAccounts | undefined {
  return debtSnapshots.get(customerId);
}

export function subscribeDebtAccounts(customerId: number, listener: (snapshot: RealtimeDebtAccounts) => void): () => void {
  let listeners = debtListeners.get(customerId);
  if (!listeners) { listeners = new Set(); debtListeners.set(customerId, listeners); }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { debtListeners.delete(customerId); debtSnapshots.delete(customerId); }
  };
}

function notifyListeners(topics: readonly RealtimeTopic[] | null, isResync: boolean) {
  if (isResync) {
    debtSnapshots.clear();
    resyncRevision += 1;
    const called = new Set<() => void>();
    for (const listener of resyncListeners) {
      if (!called.has(listener)) {
        called.add(listener);
        listener();
      }
    }
    for (const listeners of topicListeners.values()) {
      for (const listener of listeners) {
        if (!called.has(listener)) {
          called.add(listener);
          listener();
        }
      }
    }
    activeRouteRefresh?.(null, true);
    return;
  }

  if (!topics || topics.length === 0) return;

  const called = new Set<() => void>();
  for (const topic of topics) {
    topicRevisions.set(topic, (topicRevisions.get(topic) ?? 0) + 1);
    const listeners = topicListeners.get(topic);
    if (!listeners) continue;
    for (const listener of listeners) {
      if (!called.has(listener)) {
        called.add(listener);
        listener();
      }
    }
  }
  activeRouteRefresh?.(topics, false);
}

function flushPending() {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  if (hasPendingActions()) return;
  if (!pendingFullResync && pendingTopics.size === 0) return;

  const isResync = pendingFullResync;
  const topics = Array.from(pendingTopics);
  pendingFullResync = false;
  pendingTopics.clear();

  notifyListeners(isResync ? null : topics, isResync);
}

function scheduleFlush() {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushPending();
  }, COALESCE_WINDOW_MS);
}

function subscribeTopics(
  topics: readonly RealtimeTopic[] | undefined,
  listener: () => void,
): () => void {
  if (!topics || topics.length === 0) {
    resyncListeners.add(listener);
    return () => {
      resyncListeners.delete(listener);
    };
  }

  for (const topic of topics) {
    let set = topicListeners.get(topic);
    if (!set) {
      set = new Set();
      topicListeners.set(topic, set);
    }
    set.add(listener);
  }
  return () => {
    for (const topic of topics) {
      const set = topicListeners.get(topic);
      if (!set) continue;
      set.delete(listener);
      if (set.size === 0) topicListeners.delete(topic);
    }
  };
}

function computeTopicRevision(topics: readonly RealtimeTopic[] | undefined): number {
  let sum = resyncRevision;
  if (!topics) return sum;
  for (const topic of topics) {
    sum += topicRevisions.get(topic) ?? 0;
  }
  return sum;
}

function jitteredDelay(attempt: number): number {
  const base = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
  const jitter = 0.8 + Math.random() * 0.4;
  return Math.round(base * jitter);
}

interface ParsedSseEvent {
  id?: string;
  event: string;
  data: string;
}

function createSseParser(onEvent: (event: ParsedSseEvent) => void) {
  let buffer = "";
  let currentId: string | undefined;
  let currentEvent = "message";
  let dataLines: string[] = [];

  const dispatch = () => {
    if (dataLines.length === 0 && currentEvent === "message" && currentId === undefined) {
      return;
    }
    onEvent({
      id: currentId,
      event: currentEvent,
      data: dataLines.join("\n"),
    });
    currentId = undefined;
    currentEvent = "message";
    dataLines = [];
  };

  const processLine = (line: string) => {
    if (line === "") {
      dispatch();
      return;
    }
    if (line.startsWith(":")) return;

    const colonIndex = line.indexOf(":");
    const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
    let value = colonIndex === -1 ? "" : line.slice(colonIndex + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") currentEvent = value || "message";
    else if (field === "data") dataLines.push(value);
    else if (field === "id" && !value.includes("\0")) currentId = value;
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      while (true) {
        const match = buffer.match(/\r\n|\r|\n/);
        if (!match || match.index === undefined) break;
        if (match[0] === "\r" && match.index === buffer.length - 1) break;
        const line = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        processLine(line);
      }
    },
    finish() {
      // EOF never completes an SSE event. Only a blank line commits a frame
      // and its cursor; acknowledging a truncated id would lose its replay.
      buffer = "";
      currentId = undefined;
      currentEvent = "message";
      dataLines = [];
    },
  };
}

export function startRealtimeClient({
  onRouteRefresh,
  onAuthRevoked,
  demo = false,
}: {
  onRouteRefresh: RouteRefreshHandler;
  onAuthRevoked: AuthRevokedHandler;
  demo?: boolean;
}): () => void {
  if (demo) return startDemoSyncClient(onRouteRefresh, onAuthRevoked);
  debtSnapshots.clear();
  activeRouteRefresh = onRouteRefresh;

  let disposed = false;
  let stopped = false;
  let receivedReady = false;
  let lastEventId: string | null = null;
  let retryAttempt = 0;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let hiddenDisconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const clearHiddenDisconnectTimer = () => {
    if (hiddenDisconnectTimer !== null) {
      clearTimeout(hiddenDisconnectTimer);
      hiddenDisconnectTimer = null;
    }
  };

  const abortConnection = () => {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  };

  const scheduleReconnect = () => {
    if (disposed || stopped || retryTimer !== null) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const delay = jitteredDelay(retryAttempt);
    retryAttempt += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void connect();
    }, delay);
  };

  const handleServerEvent = (parsed: ParsedSseEvent) => {
    if (parsed.id) {
      lastEventId = parsed.id;
    }

    if (parsed.event === "ready") {
      retryAttempt = 0;
      if (!receivedReady) {
        // The initial rendered snapshot predates subscription registration.
        pendingFullResync = true;
        scheduleFlush();
        receivedReady = true;
      }
      return;
    }

    if (parsed.event === "auth_revoked") {
      debtSnapshots.clear();
      stopped = true;
      clearRetryTimer();
      abortConnection();
      onAuthRevoked();
      return;
    }

    if (parsed.event === "resync") {
      debtSnapshots.clear();
      pendingFullResync = true;
      scheduleFlush();
      return;
    }

    if (parsed.event === "change") {
      try {
        const body = JSON.parse(parsed.data) as { topics?: unknown; debtAccounts?: unknown };
        if (Array.isArray(body.topics)) {
          if (body.topics.includes("debtors")) {
            const snapshot = parseDebtSnapshot(body.debtAccounts);
            if (snapshot) {
              const listeners = debtListeners.get(snapshot.customerId);
              if (listeners?.size) {
                debtSnapshots.set(snapshot.customerId, snapshot);
                // Critical payment data is applied immediately. Broader route
                // refreshes still coalesce and wait for in-flight actions.
                for (const listener of listeners) listener(snapshot);
              }
            } else {
              debtSnapshots.clear();
            }
          }
          let added = false;
          for (const topic of body.topics) {
            if (isRealtimeTopic(topic)) {
              pendingTopics.add(topic);
              added = true;
            }
          }
          if (added) scheduleFlush();
        }
      } catch {
        pendingFullResync = true;
        scheduleFlush();
      }
    }
  };

  const connect = async () => {
    if (disposed || stopped || activeController !== null) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

    const controller = new AbortController();
    activeController = controller;

    try {
      const headers: Record<string, string> = { Accept: "text/event-stream" };
      if (lastEventId) {
        headers["Last-Event-ID"] = lastEventId;
      }

      const response = await fetch("/api/events", {
        method: "GET",
        headers,
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });

      if (response.status === 401 || response.status === 403) {
        stopped = true;
        clearRetryTimer();
        onAuthRevoked();
        return;
      }

      if (!response.ok || !response.body) {
        throw new Error(`SSE connection failed: ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      const parser = createSseParser(handleServerEvent);

      while (!disposed && !stopped && !controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
      }
      const tail = decoder.decode();
      if (tail) parser.push(tail);
      parser.finish();
    } catch {
      if (controller.signal.aborted || disposed || stopped) return;
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
    }

    if (!disposed && !stopped) {
      scheduleReconnect();
    }
  };

  const handleVisibilityChange = () => {
    if (disposed || stopped) return;
    if (document.visibilityState === "hidden") {
      clearRetryTimer();
      clearHiddenDisconnectTimer();
      hiddenDisconnectTimer = setTimeout(() => {
        hiddenDisconnectTimer = null;
        if (document.visibilityState === "hidden") {
          abortConnection();
        }
      }, HIDDEN_DISCONNECT_DELAY_MS);
      return;
    }

    clearHiddenDisconnectTimer();
    if (activeController === null) {
      clearRetryTimer();
      void connect();
    }
    pendingFullResync = true;
    flushPending();
  };

  const handleOnline = () => {
    if (disposed || stopped) return;
    if (document.visibilityState === "hidden") return;
    if (activeController === null) {
      clearRetryTimer();
      retryAttempt = 0;
      void connect();
    }
  };

  const handlePageHide = () => {
    clearRetryTimer();
    clearHiddenDisconnectTimer();
    abortConnection();
  };

  const handlePageShow = (event: PageTransitionEvent) => {
    if (event.persisted) handleVisibilityChange();
  };

  const unsubscribeIdle = subscribeActionsIdle(() => {
    if (pendingFullResync || pendingTopics.size > 0) {
      flushPending();
    }
  });

  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("online", handleOnline);
  window.addEventListener("pagehide", handlePageHide);
  window.addEventListener("pageshow", handlePageShow);

  void connect();

  return () => {
    disposed = true;
    debtSnapshots.clear();
    if (activeRouteRefresh === onRouteRefresh) {
      activeRouteRefresh = null;
    }
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    clearRetryTimer();
    clearHiddenDisconnectTimer();
    abortConnection();
    unsubscribeIdle();
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("online", handleOnline);
    window.removeEventListener("pagehide", handlePageHide);
    window.removeEventListener("pageshow", handlePageShow);
  };
}

/** Bounded requests, with a fresh database-backed session check on every poll. */
function startDemoSyncClient(onRouteRefresh: RouteRefreshHandler, onAuthRevoked: AuthRevokedHandler): () => void {
  activeRouteRefresh = onRouteRefresh;
  debtSnapshots.clear();
  let disposed = false;
  let stopped = false;
  let revision: string | null = null;
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryAttempt = 0;
  const hidden = () => document.visibilityState === "hidden";
  const poll = async () => {
    if (disposed || stopped || controller || hidden()) return;
    controller = new AbortController();
    const timeout = setTimeout(() => controller?.abort(), 15_000);
    try {
      const response = await fetch("/api/demo/sync", { cache: "no-store", credentials: "same-origin", signal: controller.signal });
      if (response.status === 401 || response.status === 403) {
        stopped = true;
        debtSnapshots.clear();
        onAuthRevoked();
        return;
      }
      if (!response.ok) throw new Error("Demo sync unavailable");
      const body = await response.json() as { revision?: unknown };
      if (typeof body.revision !== "string" || !/^[a-f0-9]{64}$/.test(body.revision)) throw new Error("Invalid sync revision");
      if (revision !== body.revision) {
        revision = body.revision;
        pendingFullResync = true;
        scheduleFlush();
      }
      retryAttempt = 0;
    } catch {
      retryAttempt += 1;
    } finally {
      clearTimeout(timeout);
      controller = null;
      if (!disposed && !stopped && !hidden()) timer = setTimeout(() => void poll(), retryAttempt ? jitteredDelay(retryAttempt - 1) : 3000);
    }
  };
  const resume = () => {
    if (timer) clearTimeout(timer);
    if (document.visibilityState === "hidden") controller?.abort();
    else { void poll(); flushPending(); }
  };
  const unsubscribeIdle = subscribeActionsIdle(flushPending);
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", resume);
  void poll();
  return () => {
    disposed = true;
    controller?.abort();
    if (timer) clearTimeout(timer);
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    pendingFullResync = false;
    pendingTopics.clear();
    debtSnapshots.clear();
    if (activeRouteRefresh === onRouteRefresh) activeRouteRefresh = null;
    unsubscribeIdle();
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("online", resume);
  };
}

/**
 * Returns a monotonically increasing revision number whenever any subscribed
 * topic (or a full resync) is flushed for an enabled consumer.
 */
export function useTopicRevision(
  topics?: readonly RealtimeTopic[],
  enabled = true,
): number {
  const topicKey = topics ? topics.join(",") : "";
  const stableTopics = useMemo(
    () => (topicKey ? (topicKey.split(",") as RealtimeTopic[]) : undefined),
    [topicKey],
  );
  const [revision, setRevision] = useState(() =>
    enabled ? computeTopicRevision(stableTopics) : 0,
  );

  useEffect(() => {
    if (!enabled) return;
    return subscribeTopics(stableTopics, () => {
      setRevision((value) => value + 1);
    });
  }, [stableTopics, enabled]);

  return revision;
}

/**
 * Invokes `callback` whenever any matching topic or full resync arrives.
 */
export function useRealtimeTopics(
  topics: readonly RealtimeTopic[],
  callback: () => void,
  { enabled = true }: { enabled?: boolean } = {},
): void {
  const topicKey = topics.join(",");
  const stableTopics = useMemo(
    () => (topicKey ? (topicKey.split(",") as RealtimeTopic[]) : []),
    [topicKey],
  );
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled || stableTopics.length === 0) return;
    return subscribeTopics(stableTopics, () => {
      savedCallback.current();
    });
  }, [stableTopics, enabled]);
}

/** Live debt snapshots bypass read/action deferral; payments still validate on
 * the server. Reconnects and invalidations without a snapshot use a fresh read. */
export function useDebtAccountsSnapshot(
  customerId: number,
  callback: (snapshot: RealtimeDebtAccounts) => void,
  { enabled = true }: { enabled?: boolean } = {},
): void {
  const savedCallback = useRef(callback);
  useEffect(() => { savedCallback.current = callback; }, [callback]);
  useEffect(() => {
    if (!enabled) return;
    return subscribeDebtAccounts(customerId, snapshot => savedCallback.current(snapshot));
  }, [customerId, enabled]);
}
