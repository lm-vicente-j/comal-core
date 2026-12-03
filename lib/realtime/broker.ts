import { randomUUID } from "node:crypto";
import type { UserRole } from "@/lib/auth-types";
import { CAPABILITIES, DEFAULT_ROLE_PERMISSIONS, isConfigurable, type Capability, type RolePermissions } from "@/lib/permissions";
import prisma from "@/lib/prisma";
import { toSafeInteger } from "@/lib/scaled-values";
import type { AuthorizationContext } from "@/lib/server-permissions";
import {
  canReceiveTopic,
  type RealtimeAuthRevokedPayload,
  type RealtimeChangePayload,
  type RealtimeDebtAccounts,
  type RealtimePublishMeta,
  type RealtimeReadyPayload,
  type RealtimeResyncPayload,
  type RealtimeTopic,
} from "./topics";

const MAX_BUFFER_SIZE = 500;
const MAX_TOTAL_SUBSCRIBERS = 500;
const MAX_SUBSCRIBERS_PER_USER = 20;

interface StoredEvent {
  seq: number;
  topics: readonly RealtimeTopic[];
  meta?: RealtimePublishMeta;
  debtAccounts?: RealtimeDebtAccounts;
  ts: number;
}

interface RealtimeSubscriber {
  id: string;
  userId: number;
  terminalId: string | null;
  auth: AuthorizationContext;
  ready: boolean;
  queued: StoredEvent[];
  permissionsPending?: number;
  send: (frame: string) => void;
  close: () => void;
}

interface BrokerState {
  instanceId: string;
  seq: number;
  buffer: StoredEvent[];
  subscribers: Map<string, RealtimeSubscriber>;
  authorizationRevision: number;
  permissionRevisions: Partial<Record<UserRole, number>>;
  debtQueue?: Promise<void>;
}

const globalForRealtime = globalThis as unknown as {
  __comalRealtimeBroker?: BrokerState;
  __comalCloseRealtimeStreams?: () => void;
};

function getBroker(): BrokerState {
  if (!globalForRealtime.__comalRealtimeBroker) {
    globalForRealtime.__comalRealtimeBroker = {
      instanceId: randomUUID(),
      seq: 0,
      buffer: [],
      subscribers: new Map(),
      authorizationRevision: 0,
      permissionRevisions: {},
    };
  }
  globalForRealtime.__comalRealtimeBroker.authorizationRevision ??= 0;
  globalForRealtime.__comalRealtimeBroker.permissionRevisions ??= {};
  return globalForRealtime.__comalRealtimeBroker;
}

export function formatSseEvent(event: string, data: unknown, id?: string): string {
  let frame = "";
  if (id !== undefined) {
    frame += `id: ${id}\n`;
  }
  frame += `event: ${event}\n`;
  frame += `data: ${JSON.stringify(data)}\n\n`;
  return frame;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCursor(lastEventId: string | null): { instanceId: string; seq: number } | null {
  if (!lastEventId) return null;
  const colon = lastEventId.indexOf(":");
  if (colon <= 0 || colon === lastEventId.length - 1) return null;
  const instanceId = lastEventId.slice(0, colon);
  const seqRaw = lastEventId.slice(colon + 1);
  if (!UUID_REGEX.test(instanceId) || !/^\d+$/.test(seqRaw)) return null;
  const seq = Number(seqRaw);
  if (!Number.isSafeInteger(seq) || seq < 0) return null;
  return { instanceId, seq };
}

export function canAcceptRealtimeSubscriber(): boolean {
  return getBroker().subscribers.size < MAX_TOTAL_SUBSCRIBERS;
}

/** Detects revocation or permission changes during asynchronous authorization. */
export function getRealtimeAuthorizationRevision(): number {
  return getBroker().authorizationRevision;
}

function sendSafe(subscriber: RealtimeSubscriber, frame: string): boolean {
  try {
    subscriber.send(frame);
    return true;
  } catch {
    getBroker().subscribers.delete(subscriber.id);
    try {
      subscriber.close();
    } catch {
      // Ignore close errors after transport failure.
    }
    return false;
  }
}

function deliverEvent(subscriber: RealtimeSubscriber, broker: BrokerState, event: StoredEvent): boolean {
  if (subscriber.permissionsPending !== undefined) {
    subscriber.queued.push(event);
    return true;
  }
  const allowed = event.topics.filter((topic) => canReceiveTopic(subscriber.auth, topic, event.meta));
  if (allowed.length === 0) return true;
  const payload: RealtimeChangePayload = { topics: allowed, ts: event.ts };
  if (event.debtAccounts && allowed.includes("debtors")) payload.debtAccounts = event.debtAccounts;
  return sendSafe(
    subscriber,
    formatSseEvent("change", payload, `${broker.instanceId}:${event.seq}`),
  );
}

export function subscribeRealtime(
  input: {
    auth: AuthorizationContext;
    terminalId: string | null;
    send: (frame: string) => void;
    close: () => void;
  },
  lastEventId: string | null,
): { accepted: true; unsubscribe: () => void } | { accepted: false; reason: "CAPACITY" } {
  const broker = getBroker();
  if (broker.subscribers.size >= MAX_TOTAL_SUBSCRIBERS) {
    return { accepted: false, reason: "CAPACITY" };
  }

  // Enforce per-user connection cap by evicting oldest connections for the same user.
  const sameUser: RealtimeSubscriber[] = [];
  for (const existing of broker.subscribers.values()) {
    if (existing.userId === input.auth.userId) {
      sameUser.push(existing);
    }
  }
  while (sameUser.length >= MAX_SUBSCRIBERS_PER_USER) {
    const oldest = sameUser.shift();
    if (!oldest) break;
    broker.subscribers.delete(oldest.id);
    try {
      oldest.close();
    } catch {
      // Ignore close errors on eviction.
    }
  }

  const subscriber: RealtimeSubscriber = {
    id: randomUUID(),
    userId: input.auth.userId,
    terminalId: input.terminalId,
    auth: input.auth,
    ready: false,
    queued: [],
    send: input.send,
    close: input.close,
  };

  broker.subscribers.set(subscriber.id, subscriber);

  const currentSeq = broker.seq;
  const currentId = `${broker.instanceId}:${currentSeq}`;
  let resyncReason: RealtimeResyncPayload["reason"] | null = null;
  let missedTopics: RealtimeTopic[] = [];

  if (lastEventId !== null && lastEventId !== "") {
    const parsed = parseCursor(lastEventId);
    if (!parsed) {
      resyncReason = "invalid_cursor";
    } else if (parsed.instanceId !== broker.instanceId) {
      resyncReason = "instance_changed";
    } else if (parsed.seq > currentSeq) {
      resyncReason = "invalid_cursor";
    } else if (parsed.seq < currentSeq) {
      const oldestSeq = broker.buffer[0]?.seq ?? currentSeq + 1;
      if (parsed.seq < oldestSeq - 1) {
        resyncReason = "cursor_expired";
      } else {
        const collected = new Set<RealtimeTopic>();
        for (const event of broker.buffer) {
          if (event.seq <= parsed.seq) continue;
          for (const topic of event.topics) {
            if (canReceiveTopic(subscriber.auth, topic, event.meta)) {
              collected.add(topic);
            }
          }
        }
        missedTopics = Array.from(collected);
      }
    }
  }

  const readyPayload: RealtimeReadyPayload = {
    instanceId: broker.instanceId,
    seq: currentSeq,
    resync: resyncReason !== null,
  };

  // Never acknowledge missed events until their change/resync frame arrives.
  const readyId = resyncReason !== null || missedTopics.length > 0 ? undefined : currentId;
  if (!sendSafe(subscriber, formatSseEvent("ready", readyPayload, readyId))) {
    return { accepted: true, unsubscribe: () => broker.subscribers.delete(subscriber.id) };
  }

  if (resyncReason !== null) {
    const resyncPayload: RealtimeResyncPayload = { reason: resyncReason, ts: Date.now() };
    sendSafe(subscriber, formatSseEvent("resync", resyncPayload, currentId));
  } else if (missedTopics.length > 0) {
    const changePayload: RealtimeChangePayload = { topics: missedTopics, ts: Date.now() };
    sendSafe(subscriber, formatSseEvent("change", changePayload, currentId));
  }

  subscriber.ready = true;
  if (subscriber.queued.length > 0) {
    const pending = subscriber.queued.splice(0, subscriber.queued.length);
    for (const event of pending) {
      if (event.seq <= currentSeq) continue;
      if (!deliverEvent(subscriber, broker, event)) break;
    }
  }

  return {
    accepted: true,
    unsubscribe: () => {
      broker.subscribers.delete(subscriber.id);
    },
  };
}

/**
 * Publishes domain invalidation topics strictly after database commit.
 * Filters each event per subscriber before writing to SSE streams.
 */
export function publishChange(
  topics: readonly RealtimeTopic[],
  meta?: RealtimePublishMeta,
  debtAccounts?: RealtimeDebtAccounts,
): number {
  const broker = getBroker();
  const uniqueTopics = Array.from(new Set(topics));
  if (uniqueTopics.length === 0) return broker.seq;

  broker.seq += 1;
  const event: StoredEvent = {
    seq: broker.seq,
    topics: uniqueTopics,
    meta,
    debtAccounts,
    ts: Date.now(),
  };

  broker.buffer.push(event);
  if (broker.buffer.length > MAX_BUFFER_SIZE) {
    broker.buffer.shift();
  }

  for (const subscriber of Array.from(broker.subscribers.values())) {
    if (!subscriber.ready || subscriber.permissionsPending !== undefined) {
      subscriber.queued.push(event);
      if (subscriber.queued.length > MAX_BUFFER_SIZE) {
        broker.subscribers.delete(subscriber.id);
        try { subscriber.close(); } catch { /* Transport already closed. */ }
      }
      continue;
    }
    deliverEvent(subscriber, broker, event);
  }

  return event.seq;
}

/** Serialize snapshot reads and publication so a late publisher cannot replay
 * an older debt state after a newer collection. Called only after commit. */
export function publishDebtChange(topics: readonly RealtimeTopic[], customerId: number): Promise<number> {
  const broker = getBroker();
  const task = (broker.debtQueue ?? Promise.resolve()).then(async () => {
    let snapshot: RealtimeDebtAccounts | undefined;
    try {
      const rows = await prisma.debtors.findMany({
        where: { customerID: customerId, status: "DEBT", sales: { status: "DEBT" } },
        select: { id: true, saleID: true, amountCents: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 201,
      });
      // Bound replay memory and stream frame sizes; larger accounts resync
      // through the authenticated read instead of filling subscriber queues.
      if (rows.length <= 200) snapshot = {
        customerId,
        accounts: rows.map(row => ({ id: row.id, saleId: row.saleID, amount: toSafeInteger(row.amountCents) })),
      };
    } catch {
      // A saved payment stays successful if notification enrichment fails.
      // The ordinary topic still invalidates clients for an authorized read.
    }
    return publishChange(topics, undefined, snapshot);
  });
  broker.debtQueue = task.then(() => undefined, () => undefined);
  return task;
}

async function loadRolePermissions(role: UserRole): Promise<RolePermissions> {
  const permissions: RolePermissions = { ...DEFAULT_ROLE_PERMISSIONS[role] };
  if (role === "ADMIN") return permissions;

  const saved = await prisma.rolePermission.findMany({
    where: { role },
    select: { capability: true, enabled: true },
  });
  for (const row of saved) {
    if (
      (CAPABILITIES as readonly string[]).includes(row.capability)
      && isConfigurable(role, row.capability as Capability)
    ) {
      permissions[row.capability as Capability] = row.enabled;
    }
  }
  return permissions;
}

/**
 * Reloads live permissions on active streams for the modified role before
 * notifying affected subscribers so subsequent events honor the new matrix.
 */
export async function notifyRolePermissionsChanged(role: UserRole): Promise<void> {
  const broker = getBroker();
  const revision = ++broker.authorizationRevision;
  broker.permissionRevisions[role] = revision;
  for (const subscriber of broker.subscribers.values()) {
    if (subscriber.auth.role === role) subscriber.permissionsPending = revision;
  }
  try {
    const freshPermissions = await loadRolePermissions(role);
    if (broker.permissionRevisions[role] !== revision) return;
    for (const subscriber of broker.subscribers.values()) {
      if (subscriber.auth.role === role) {
        subscriber.auth = { ...subscriber.auth, permissions: freshPermissions };
        subscriber.permissionsPending = undefined;
        if (subscriber.ready) {
          for (const event of subscriber.queued.splice(0)) {
            if (!deliverEvent(subscriber, broker, event)) break;
          }
        }
      }
    }
  } catch (error) {
    console.error("Failed to reload realtime role permissions", error);
    if (broker.permissionRevisions[role] !== revision) return;
    // Reconnect through live authorization rather than retain stale grants.
    for (const subscriber of Array.from(broker.subscribers.values())) {
      if (subscriber.auth.role !== role) continue;
      broker.subscribers.delete(subscriber.id);
      try { subscriber.close(); } catch { /* Transport already closed. */ }
    }
  }

  publishChange(["permissions"], { targetRole: role });
}

/**
 * Immediately terminates active SSE streams belonging to a revoked user or terminal.
 */
export function revokeRealtimeSessions(filter: { userId?: number; terminalId?: string }): void {
  const broker = getBroker();
  broker.authorizationRevision += 1;
  const payload: RealtimeAuthRevokedPayload = {
    reason: "session_revoked",
    ts: Date.now(),
  };
  const frame = formatSseEvent("auth_revoked", payload);

  for (const subscriber of Array.from(broker.subscribers.values())) {
    const matchesUser = filter.userId !== undefined && subscriber.userId === filter.userId;
    const matchesTerminal = filter.terminalId !== undefined && subscriber.terminalId === filter.terminalId;
    if (!matchesUser && !matchesTerminal) continue;

    broker.subscribers.delete(subscriber.id);
    try {
      subscriber.send(frame);
    } catch {
      // Ignore write failures on already-closing streams.
    }
    try {
      subscriber.close();
    } catch {
      // Ignore close errors.
    }
  }
}

export function closeAllRealtimeStreams(): void {
  const broker = getBroker();
  const active = Array.from(broker.subscribers.values());
  broker.subscribers.clear();
  for (const subscriber of active) {
    try {
      subscriber.close();
    } catch {
      // Ignore close errors during shutdown.
    }
  }
}

globalForRealtime.__comalCloseRealtimeStreams = closeAllRealtimeStreams;
