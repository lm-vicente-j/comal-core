# Operational synchronization and SSE

Connected terminals receive notifications after saved changes and refresh only
the affected views. HTTP channels serve different purposes:

- **Server Actions and RSC requests** read and write application data. Actions
  retain their authorization, validation and transaction rules; operations that
  require idempotency or advisory locks enforce them on the server.
- **The SSE stream (`GET /api/events`)** sends permission-filtered topic
  notifications and bounded current debt-account snapshots. Open debt payment
  dialogs apply snapshots immediately; other consumers request affected data.
- **Critical debt reads (`GET /api/debts/:customerId`)** load open confirmations
  and recover after reconnects or notifications without a snapshot. This endpoint
  is authenticated, checks current terminal/session access and never caches data.

An established idle dashboard connection sends no periodic data requests and
causes no background database queries. Keepalive comments keep the transport
open without reading PostgreSQL.

## End-to-end update lifecycle

POS views subscribe to the `sales` topic through their route refresh. Creating,
editing, cancelling or settling a table, guest or registered-customer order
publishes after commit. The selected account and its unconfirmed checkout receive
the updated server snapshot without document navigation.

```mermaid
sequenceDiagram
    participant TerminalA as "Terminal A (Writer)"
    participant Action as "Server Action (HTTP POST)"
    participant DB as "PostgreSQL"
    participant Broker as "RealtimeBroker (globalThis)"
    participant SSE as "GET /api/events (SSE)"
    participant TerminalB as "Terminal B (Listener)"

    TerminalB->>SSE: "GET /api/events (cookies + Last-Event-ID)"
    SSE->>DB: "getCurrentAuthorization() & auth()"
    SSE->>Broker: "subscribeRealtime(auth, terminalId)"
    SSE-->>TerminalB: "event: ready (catch-up frames follow when needed)"

    TerminalA->>Action: "HTTP POST mutation (e.g. createSale)"
    Action->>DB: "prisma.$transaction(...) -> COMMIT"
    Action->>Broker: "publishChange([sales, inventory, ...])"
    Broker->>SSE: "Filter topics via canReceiveTopic(sub.auth)"
    SSE-->>TerminalB: "event: change { topics, ts }"
    Note over TerminalB: "Coalesce (120 ms); defer while trackAction() pending or tab hidden"
    TerminalB->>Action: "Selective HTTP read (router.refresh() or paginated POST)"
```

Debt mutations use `publishDebtChange` to read and publish the affected customer's
current accounts after commit. Open confirmations apply that SSE snapshot
directly, before the coalesced route refresh. Initial and recovery reads use
`GET /api/debts/:customerId`.

### Post-commit invariant

Server Actions call [`publishChange`](../lib/realtime/broker.ts),
[`publishDebtChange`](../lib/realtime/broker.ts),
[`notifyRolePermissionsChanged`](../lib/realtime/broker.ts) and
[`revokeRealtimeSessions`](../lib/realtime/broker.ts) only after the database
write succeeds or an explicit transaction commits. Failed validation,
rolled-back transactions and commit-time constraint failures emit nothing.

## SSE endpoint and wire protocol

[`app/api/events/route.ts`](../app/api/events/route.ts) runs on the Node.js
runtime (`dynamic = "force-dynamic"`):

1. Runs `deploymentResponse(request)` and returns `503` if readiness checks fail.
2. Runs `getCurrentAuthorization()` and `auth()` to verify live user status,
   role, `credentialVersion`, terminal authorization (`comal_terminal` cookie and
   `terminal.credentialVersion`), and `AUTH_SESSION_MAX_AGE` (8 hours). Invalid
   or expired sessions receive `401` (`Cache-Control: no-store`).
3. Checks subscriber capacity (`500` total streams) and returns `503` if full.
   A revocation or permission change during asynchronous authorization also
   returns `503`, forcing the next attempt to validate a fresh session.
4. Opens a `ReadableStream<Uint8Array>` with headers:
   - `Content-Type: text/event-stream; charset=utf-8`
   - `Cache-Control: no-cache, no-store, no-transform`
   - `X-Accel-Buffering: no`
5. Emits `: keepalive\n\n` comments every 25 seconds without querying PostgreSQL.
6. Schedules an automatic `auth_revoked` frame and stream close at
   `authenticatedAt + AUTH_SESSION_MAX_AGE * 1000`.
7. Bounds each stream's pending output to 64 KiB and disconnects consumers
   that stop draining it; replay/resync recovers changes after reconnection.

Reconnects send `Last-Event-ID: <instanceId>:<seq>`. A nonempty header takes
precedence over the `lastEventId` query parameter; an empty header falls back
to that parameter. Invalid or expired cursors request a full resync.

### Wire events

Frames carry topic names, timestamps, cursor state and control reasons. Debt
change frames may also include the affected customer's ID and current notes
(`id`, `saleId`, safe-integer `amount` in cents), visible only to authorized debt
subscribers. They contain no customer names or credentials:

| Event | Payload | Purpose |
| --- | --- | --- |
| `ready` | `{"instanceId":"<uuid>","seq":42,"resync":false}` | Confirms stream open and communicates cursor state |
| `change` | `{"topics":["sales","jornada.cash"],"ts":1733200000000}` with optional `debtAccounts: { customerId, accounts }` | Notifies authorized domains and immediately updates open debt confirmations after commit |
| `resync` | `{"reason":"cursor_expired" \| "instance_changed" \| "invalid_cursor","ts":...}` | Tells the client to refresh active route RSC and mounted lists |
| `auth_revoked` | `{"reason":"session_revoked" \| "session_expired","ts":...}` | Terminates client retries and forces `router.refresh()` |
| `: keepalive` | *(SSE comment)* | Keeps idle proxies/NAT connections alive every 25 s |

## Topics, permissions and selective refresh

[`lib/realtime/topics.ts`](../lib/realtime/topics.ts) defines the 15 domain
topics and evaluates `canReceiveTopic(auth, topic, meta)` on the server before
writing any frame:

| Topic | Server authorization (`canReceiveTopic`) | Post-commit publishers | Client subscribers |
| --- | --- | --- | --- |
| `sales` | Any signed-in user | `createSale`, `closeAccountAction`, `cancelSaleAction`, `updateSaleQuantity`, `toDebt`, `payAccount` | `/pos` (RSC), `/admin/jornada` (RSC) |
| `debtors` | Any signed-in user | `createSale` (`DEBT`), `cancelSaleAction` / `updateSaleQuantity` (active debt), `toDebt`, `payAccount` | `/debtors` (RSC + `getAllDebtors` + open debt confirmations), `/admin/reports` |
| `products` | Any signed-in user | `saveProduct`, `deleteProduct`, `setProductActive`, `setSupplyActive` | `/pos` (RSC), `/admin/menu` (`getProductPage`) |
| `customers` | Any signed-in user | `saveCustomer`, customer-linked sales/debts | `/pos` (RSC + open customer picker), `/admin/crm`, `/debtors`, `/admin/statistics`, `/admin/reports` |
| `settings` | Any signed-in user | `saveSettings` | `/pos` (RSC), `/admin/settings` (RSC), `/admin/jornada` (RSC), open transfer confirmation CLABE |
| `jornada.status` | Any signed-in user | `openJornada`, `closeJornada` | Layout (`JornadaBanner` RSC), `/pos`, `/debtors`, `/expenses` (`hasOpenJornada`), `/admin/roster` (`hasOpenJornada`), `/admin/jornada`, `/admin/savings` |
| `jornada.cash` | `jornada.viewCash` or `jornada.reconcile` | Shift lifecycle, `recordCashCount`, `recordCashHandover`, `PAID` sales/collections, `saveExpense`, `saveSalaryPayment`, savings cash transfers | Layout (`JornadaBanner` RSC only when `jornada.viewCash`), `/admin/jornada` (RSC + count history), `/admin/savings` (`getSavingsOverview`) |
| `inventory` | `inventory.manage` or `catalog.manage` | `saveSupply`, `setSupplyActive`, `createSale`, `cancelSaleAction`, `updateSaleQuantity` | `/admin/inventory`, `/admin/menu` (table + supply picker) |
| `expenses` | `reports.operational`, or `expenses.create` when `meta.actorId === userId` | `saveExpense`, `performSavingsOperation` (`spend`) | `/expenses` (`getExpenses`) |
| `savings` | `ADMIN` (`savings.manage`) | `performSavingsOperation`, `saveMovement`, `addContribution`, `saveGoal`, `cancelGoal` | `/admin/savings` (overview, goals, movements, pickers) |
| `payrolls` | `ADMIN` (`payrolls.manage`) | `saveSalaryPayment` | `/admin/roster` (`getSalaryHistory`) |
| `analytics` | `reports.operational` | Paid/debt sales, collections, expenses, salaries, savings spend | `/admin/statistics`, `/admin/reports` |
| `users` | `ADMIN` or `jornada.reconcile` | `createStaff`, `regenerateStaffPin`, `saveUser` | `/admin/access` (`getStaffPage`), `/admin/roster` (picker + selected employee), `/admin/jornada` (RSC handover recipients) |
| `terminals` | `ADMIN` | `requestTerminalLink`, `approveTerminalRequest`, `updateTerminal`, `revokeTerminal` | `/admin/access` (`listTerminals`, `listTerminalRequests`) |
| `permissions` | `ADMIN` or `auth.role === meta.targetRole` | `saveRolePermissions` | Layout (`PermissionProvider` / `Sidebar` / `JornadaBanner` RSC), `/admin/access` (`RolePermissionPanel`) |

`jornada.status` is available to every signed-in operator. Cash notifications
require `jornada.viewCash` or `jornada.reconcile`; the shared layout refreshes
cash data only for operators with `jornada.viewCash`.

Open debt payment dialogs subscribe to `debtors` and `jornada.status`, reload
the selected customer's current accounts and ignore superseded reads. Live debt
snapshots update open confirmations directly from the SSE frame, bypassing the
120 ms coalescing and in-flight action deferral used for broader route refreshes.
The client retains snapshots only for currently subscribed customer dialogs and
discards them on resync, disconnect cleanup, revocation and ordinary debt
invalidations without a snapshot. A changed
account set or amount clears received cash and dismisses transfer confirmation.
The authenticated, uncached debt endpoint provides initial and recovery reads
outside the Server Action queue. Other debt views retain their Server Action reads.
Collection elsewhere removes settled customers from the live list and dismisses
their row dialogs. Payment requests carry the confirmed total; the server locks
sale/debt rows and rejects a mismatch even when an event is delayed.

Debt conversion, collection, direct debt creation, cancellation and quantity
changes publish the current customer snapshot after commit. Snapshot reads and
publication are serialized so a late publisher cannot deliver an older debt
state after a newer one. Snapshots are capped at 200 notes; larger accounts or a
failed enrichment query send an ordinary invalidation for an authorized read.
Reconnect replay coalesces missed topics and obtains fresh data instead of
replaying stale monetary snapshots. Failed notification enrichment does not
change a committed payment's result.

Count history subscribes to `jornada.cash`, `jornada.status` and `permissions`.
It reloads the applied filters and current page without changing filter drafts.
Recount actions require `jornada.reconcile` in the interface and on the server.
The saved-count dialog remains mounted independently of live history rows.

### Route-level `router.refresh()` scoping

[`getRouteRscTopics(pathname, permissions)`](../lib/realtime/topics.ts) restricts
`router.refresh()` calls in [`AutoRefresh`](../components/layout/auto-refresh.tsx):

- **Layout baseline (every dashboard route):** `permissions`, `jornada.status`,
  plus `jornada.cash` only if the user holds `jornada.viewCash`.
- **Route RSC additions:** `/pos` adds `sales`, `products`, `customers`, `settings`;
  `/debtors` adds `debtors`; `/admin/jornada` adds `jornada.cash`, `sales`, `users`,
  `settings`; `/admin/settings` adds `settings`.
- **Client-paginated routes** (`/admin/crm`, `/admin/inventory`, `/admin/menu`,
  `/expenses`, `/admin/roster`, `/admin/access`, `/admin/statistics`,
  `/admin/reports`, `/admin/savings`): add no extra route RSC topics; their
  paginated hooks and client state refresh directly when their subscribed topics
  arrive.

## Server broker, replay and live revocation

[`lib/realtime/broker.ts`](../lib/realtime/broker.ts) stores a single in-process
broker on `globalThis.__comalRealtimeBroker` (preserving state across Next.js
development HMR reloads):

- **Cursor & ring buffer:** Each running process generates an `instanceId` UUID
  and increments a monotonic `seq` integer, retaining the last `500` events.
- **Connection limits:** Caps active streams at `500` globally and `20` per user
  (evicting the oldest stream for that user when exceeded).
- **Race-free `Last-Event-ID` replay:** On reconnect, the broker registers the
  subscriber before evaluating the cursor `<instanceId>:<seq>`:
  - Matching `instanceId` and `seq === currentSeq`: emits `ready` (`resync: false`)
    and zero catch-up events.
  - Matching `instanceId` and `seq` still inside the 500-event buffer: collects
    missed events with `seq > clientSeq`, filters topics through
    `canReceiveTopic`, deduplicates them and emits one coalesced `change` event.
  - Different `instanceId` (server restart or another instance), evicted `seq`,
    or invalid cursor: emits `ready` (`resync: true`) followed by `event: resync`.
  - Any live event published while handshaking (`seq > currentSeq`) is queued on
    the subscriber and flushed immediately after `ready`, avoiding gaps or
    duplicates.
  - When replay or resync is required, `ready` has no SSE `id`. The catch-up
    frame carries the new cursor so a dropped connection cannot acknowledge
    changes the client never received.
- **Live permission & session revocation:**
  - `saveRolePermissions` calls `notifyRolePermissionsChanged(role)`, which reloads
    live `RolePermissions` from PostgreSQL on active streams for that role before
    publishing `permissions`. Events wait during that reload and are filtered
    with the fresh matrix. A failed reload closes affected streams so their
    reconnect must authorize again; superseded reload results are ignored.
  - `regenerateStaffPin`, role/active changes in `saveUser`, terminal type
    changes in `updateTerminal` and `revokeTerminal` call
    `revokeRealtimeSessions(...)`, sending `auth_revoked` and closing affected
    streams immediately.
- **Graceful shutdown:** [`scripts/server.mjs`](../scripts/server.mjs) calls
  `globalThis.__comalCloseRealtimeStreams?.()` on `SIGINT`/`SIGTERM` so active
  SSE sockets close cleanly before `server.close()`.

## Client runtime and `trackAction` coordination

[`lib/realtime/client.ts`](../lib/realtime/client.ts) manages one SSE connection
per visible dashboard tab using `fetch("/api/events")` + `ReadableStream` +
`AbortController`:

- **Why `fetch` instead of `EventSource`:** Inspects `401`/`403` HTTP responses to
  stop retrying immediately on revoked sessions and sends `Last-Event-ID` headers
  across controlled visibility/backoff reconnects.
- **Coalescing & in-flight deferral:** Accumulates incoming topics for **120 ms**
  and defers flushing while `document.visibilityState === "hidden"` or
  [`hasPendingActions()`](../lib/action-tracker.ts) is `true`. Once all wrapped
  mutations finish, [`subscribeActionsIdle`](../lib/action-tracker.ts) drains
  queued refreshes immediately.
- **Product-save completion:** The tracked promise includes the success handler
  and explicit list invalidation, coordinating the local reload with queued SSE
  notifications before the resolved page is applied.
- **Initial snapshot catch-up:** The first `ready` schedules one full resync,
  covering writes between rendering the initial data and subscribing to SSE.
- **Frame integrity:** Only blank-line-terminated SSE frames advance the
  cursor. Incomplete frames at EOF are discarded and replayed on reconnect.
- **Reconnect backoff:** Retries network or `5xx` interruptions with jittered
  exponential backoff (`1s, 2s, 4s, 8s, 15s, 30s`) and reconnects immediately
  on browser `online` events.
- **Tab visibility & HTTP/1.1 pool protection:** Aborts the SSE stream 10 seconds
  after a tab becomes `hidden` so background tabs do not exhaust the browser's
  6-connection-per-origin HTTP/1.1 limit. When the tab returns to `visible`, it
  reconnects with `Last-Event-ID` and triggers a single catch-up resync.
  A persisted `pageshow` also reconnects and resyncs after browser Back/Forward
  cache restoration.
- **Consumer hooks:**
  - [`useTopicRevision(topics, enabled)`](../lib/realtime/client.ts) drives
    [`usePaginatedResource`](../components/pagination/use-paginated-resource.ts),
    [`usePaginatedTable`](../components/pagination/use-paginated-table.ts) and
    `StatisticsManager`, open POS customer pickers and the selected payroll
    employee. Disabled pickers do not fetch on topic changes.
  - [`useRealtimeTopics(topics, callback, options)`](../lib/realtime/client.ts)
    drives imperative refreshes such as `hasOpenJornada()` in Expenses and Roster,
    `getSavingsOverview()` in Savings, and `listTerminals()` /
    `listTerminalRequests()` / `RolePermissionPanel` in Access (where expiring
    terminal requests schedule a single one-shot `setTimeout` at the earliest
    `expiresAt` instead of polling).
  - [`useDebtAccountsSnapshot(customerId, callback, options)`](../lib/realtime/client.ts)
    applies live debt-account snapshots before topic coalescing or action
    deferral. It retains data only while that customer's dialog is subscribed.

The POS derives the selected customer's display name and alias from refreshed
server data. Payroll reloads the selected employee when `users` changes, even
when its picker is closed. Desktop CRM submits the edited customer-name field.

> Unauthenticated device pairing on `/login` (`login-experience.tsx`) remains a
> short-lived 2.5 s status check only while a browser has a pending terminal-link
> request, and the Debtors relative-time badge (`debts-columns.tsx`) updates only
> local browser clock text every 60 s with zero network traffic.

## Deployment and operational limits

- **Database connections:** The broker uses no dedicated database listener
  connection. It shares the application's runtime pool, whose limit is four
  connections per process; see [`lib/database-pool.ts`](../lib/database-pool.ts).
  This does not require a session-based PostgreSQL connection through a pooler.
- **Reverse proxies (nginx):** Disable response buffering on `/api/events` so
  events and keepalives stream without delay; see [Deployment](deploy.md).
- **Process boundary:** Run writes and SSE connections in one long-running
  Node.js process (`npm start`). Broker state and revocation signals are local
  to that process. Independent processes or serverless instances do not relay
  events to each other. Reconnecting to a different process requests a resync,
  but does not provide live updates between processes while streams stay open.
  Multiple processes need shared event delivery before they can provide the
  same synchronization guarantees.

See [Testing](testing.md#server-driven-synchronization-72-2026-12-03) for
regression coverage and commands.
