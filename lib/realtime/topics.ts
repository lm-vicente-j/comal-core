import type { UserRole } from "@/lib/auth-types";
import type { RolePermissions } from "@/lib/permissions";

export const REALTIME_TOPICS = [
  "sales",
  "debtors",
  "expenses",
  "inventory",
  "products",
  "customers",
  "jornada.status",
  "jornada.cash",
  "savings",
  "payrolls",
  "settings",
  "users",
  "terminals",
  "permissions",
  "analytics",
] as const;

export type RealtimeTopic = (typeof REALTIME_TOPICS)[number];

export interface RealtimeReadyPayload {
  instanceId: string;
  seq: number;
  resync: boolean;
}

export interface RealtimeChangePayload {
  topics: RealtimeTopic[];
  ts: number;
  debtAccounts?: RealtimeDebtAccounts;
}

export interface RealtimeDebtAccounts {
  customerId: number;
  accounts: { id: number; saleId: number; amount: number }[];
}

export interface RealtimeResyncPayload {
  reason: "cursor_expired" | "instance_changed" | "invalid_cursor";
  ts: number;
}

export interface RealtimeAuthRevokedPayload {
  reason: "session_revoked" | "session_expired";
  ts: number;
}

export interface RealtimePublishMeta {
  /** Server-only: used to scope `expenses` when subscriber lacks `reports.operational`. */
  actorId?: number;
  /** Server-only: used to scope `permissions` updates to the affected role (+ ADMIN). */
  targetRole?: UserRole;
}

export interface RealtimeAuthorization {
  userId: number;
  role: UserRole;
  permissions: RolePermissions;
}

const REALTIME_TOPIC_SET: ReadonlySet<string> = new Set(REALTIME_TOPICS);

export function isRealtimeTopic(value: unknown): value is RealtimeTopic {
  return typeof value === "string" && REALTIME_TOPIC_SET.has(value);
}

export function canReceiveTopic(
  auth: RealtimeAuthorization,
  topic: RealtimeTopic,
  meta?: RealtimePublishMeta,
): boolean {
  switch (topic) {
    case "sales":
    case "debtors":
    case "products":
    case "customers":
    case "settings":
    case "jornada.status":
      return true;
    case "jornada.cash":
      return Boolean(auth.permissions["jornada.viewCash"] || auth.permissions["jornada.reconcile"]);
    case "inventory":
      return Boolean(auth.permissions["inventory.manage"] || auth.permissions["catalog.manage"]);
    case "expenses":
      return Boolean(
        auth.permissions["reports.operational"]
        || (auth.permissions["expenses.create"] && meta?.actorId === auth.userId),
      );
    case "savings":
      return auth.role === "ADMIN" && Boolean(auth.permissions["savings.manage"]);
    case "payrolls":
      return auth.role === "ADMIN" && Boolean(auth.permissions["payrolls.manage"]);
    case "analytics":
      return Boolean(auth.permissions["reports.operational"]);
    case "users":
      return auth.role === "ADMIN" || Boolean(auth.permissions["jornada.reconcile"]);
    case "terminals":
      return auth.role === "ADMIN";
    case "permissions":
      return auth.role === "ADMIN" || (meta?.targetRole !== undefined && auth.role === meta.targetRole);
  }
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Returns the topics that require a server-component `router.refresh()` for
 * the dashboard layout and the currently active route.
 */
export function getRouteRscTopics(
  pathname: string,
  permissions: RolePermissions | null,
): readonly RealtimeTopic[] {
  const topics = new Set<RealtimeTopic>(["permissions", "jornada.status"]);
  if (permissions?.["jornada.viewCash"]) {
    topics.add("jornada.cash");
  }

  if (matchesPrefix(pathname, "/pos")) {
    topics.add("sales");
    topics.add("products");
    topics.add("customers");
    topics.add("settings");
  } else if (matchesPrefix(pathname, "/debtors")) {
    topics.add("debtors");
  } else if (matchesPrefix(pathname, "/admin/jornada")) {
    topics.add("jornada.cash");
    topics.add("sales");
    topics.add("users");
    topics.add("settings");
  } else if (matchesPrefix(pathname, "/admin/settings")) {
    topics.add("settings");
  }

  return Array.from(topics);
}
