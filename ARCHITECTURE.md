# Architecture

Comal Core runs pages, authentication and business operations in one Next.js
application. Browsers call Server Actions, which read and write PostgreSQL
through Prisma. Desktop and mobile views share this backend.

CRM, Inventory, Menu and Debtors table owners explicitly opt out of React
Compiler memoization while using TanStack Table v8's mutable instance API.
Other components retain the normal compiler/lint behavior.

`scripts/server.mjs` starts the Node HTTP server and prepares Next.js.
`lib/http-server.mjs` validates HTTP and upgrade headers before Next.js normalizes
paths. It shares `lib/canonical-origin.mjs` with `proxy.ts`; app modules use its
TypeScript wrapper. Validated host headers are normalized for Next's Server
Action CSRF check. Runtime checks use a compiled migration manifest. If a
migration file is missing, verification fails; the manifest keeps the list of
required migrations fixed.

## Request flow

```mermaid
flowchart TB
    subgraph CLIENT["Client"]
        B["Desktop or mobile browser<br/>UI, forms, HTTP actions and SSE listener"]
    end
    subgraph SERVER["Node.js application server"]
        E["scripts/server.mjs<br/>Load environment; create server; prepare Next.js; listen"]
        E -. "Starts server with header guard" .-> I["lib/http-server.mjs<br/>Original-header validation and canonical host normalization"]
        I --> N["Next.js normalization and routing"]
        N --> P["proxy.ts<br/>Origin, readiness, session and route permissions"]
        N -->|"Excluded assets"| S["Static, image and icon handlers"]
        P --> R["Server Components, Server Actions, Auth.js and API routes<br/>SSE events and debt recovery reads; independent authorization checks"]
        P -. "Data for readiness and session checks" .-> D["Prisma client and pg adapter"]
        R -. "Server-side reads and writes" .-> D
        R -. "Post-commit topics and bounded debt snapshots" .-> B
    end
    B -->|"HTTP writes/reads and GET /api/events SSE"| I
    R -->|"HTML, RSC data, JSON, SSE or redirect"| B
    S -->|"Asset response"| B
    D <--> DB[("PostgreSQL")]
```

Both navigation and Server Action requests enter the same Node server. For the
startup steps, external HTTPS proxy, validation outcomes and response branches,
see the [detailed request-flow diagram](docs/middleware.md#application-startup-and-request-flow).

[`lib/deployment.ts`](lib/deployment.ts) checks the runtime database, migrations
and checksums, secrets, canonical origin, and installation marker on each request.
`/login` shows diagnostics, first-owner setup, or login. Diagnostics run before
Auth.js.

`lib/canonical-origin.ts` validates original host headers and redirect targets.
Incompatible hosts or protocols return 421; incomplete configuration blocks
operations with 503. Session and terminal cookies are host-only, with security
attributes set from the canonical protocol. Migrations and bootstrap eligibility
rules remain unchanged.

[`proxy.ts`](proxy.ts) uses [`app/auth.config.ts`](app/auth.config.ts) to check
sessions and route access. Guests can reach `/login`. Authenticated users denied
a route are redirected to `/pos`. See [Request interception](docs/middleware.md).

Server Components load page data. Client Components handle dialogs, filters,
optimistic updates and action calls. Paginated lists load through client calls
to Server Actions. Each action checks its own session or role; route permissions
do not replace these checks. Auth.js exposes GET and POST
handlers through [`app/api/auth/[...nextauth]/route.ts`](app/api/auth/[...nextauth]/route.ts).

## Code map

| Location | Responsibility |
| --- | --- |
| `app/(auth)/login/` | One-time owner setup, owner login, fixed/mobile staff login, and browser-link request flow |
| `app/(dashboard)/layout.tsx` | Navigation, jornada banner and refresh |
| `app/(dashboard)/page.tsx` | Welcome page |
| `app/(dashboard)/pos/` | Desktop/mobile sales views and optimistic updates |
| `app/(dashboard)/debtors/`, `expenses/` | Debt collection and expense screens |
| `app/(dashboard)/admin/` | Administration, jornada, statistics and reports |
| `components/layout/` | Shared navigation, banner and refresh components |
| `components/pagination/` | Pagination controls and server-page loading for desktop and mobile |
| `lib/pagination/` | Server-safe list contract, validation, limits, offsets and metadata |
| `components/ui/` | Shared Radix/shadcn UI components |
| `components/Sales-input-client.tsx` | Desktop receipt, settlement and debt dialogs |
| `components/printing/` | Shared receipt printing hook, paid-receipt and error dialogs, 58/80 mm preview/print template, and printing settings |
| `components/Transfer-confirmation-dialog.tsx` | Manual transfer confirmation |
| `lib/actions/` | Business queries, mutations and Zod schemas |
| `lib/printing/` | Receipt builder, business logo validation/dithering, ESC/POS encoder, LAN TCP/9100 transport and server `setting` reader/writer |
| `lib/action-result.ts` | Standardized `ActionResult<T>` contract (`actionOk`, `actionFail`) |
| `lib/cash-change.ts` | Integer-cent cash input parsing and change/shortfall calculation |
| `lib/monetary.ts` | Exact `BigInt` half-to-even rounding, recipe costing and proportional cent allocation |
| `lib/scaled-values.ts` | Safe-integer boundary conversion, parsing and formatting for cents and milliunits |
| `lib/jornada-cash.ts` | Shared cash cut, accepted handover adjustments and receiving-shift sale filter |
| `lib/actions/jornada.ts` | Shift lifecycle, current custody, recipient eligibility, PIN-confirmed handovers and authorized count history |
| `lib/cash-count.ts`, `components/cash-count-form.tsx` | Validated denomination inputs, count DTOs and shared compact count form |
| `lib/analytics.ts` | Date ranges, report types, formatting and CSV helpers |
| `lib/pos-source.ts` | Account identifiers and display labels |
| `lib/ticket-reservations.ts` | PostgreSQL-backed guest ticket reservations and advisory locks |
| `lib/auth.ts`, `lib/auth-credentials.ts`, `lib/auth-lockout.ts`, `app/auth.config.ts` | Credentials provider, role verification, login lockout, JWT and session callbacks |
| `lib/permissions.ts`, `lib/server-permissions.ts`, `lib/auth-types.ts` | Route access, capability catalog, current server authorization and role types |
| `app/api/events/route.ts`, `lib/realtime/` | Authenticated SSE operational sync endpoint, post-commit topic broker, permission matrix and client hooks |
| `app/api/debts/[customerId]/route.ts` | Authenticated, uncached initial and recovery reads for debt confirmations |
| `lib/action-tracker.ts` | Client counter of tracked requests (`trackAction`, `subscribeActionsIdle`) |
| `lib/prisma.ts` | Runtime client, connection pool and development singleton |
| `lib/database-env.ts` | Runtime and migration URL selection, including isolated Preview connections |
| `lib/device-settings.ts`, `lib/store.ts` | Persisted browser UI state |
| `next.config.ts` | Next.js configuration, HTTP security headers and disabled Server Action argument logging |
| `prisma/schema.prisma`, `prisma/migrations/` | Database models and schema history |
| `prisma/seed.ts`, `prisma/sequence_fix.ts` | Demo data and manual sequence repair |
| `tests/` | Unit, integration, property, fuzz, adversarial, browser and benchmark suites; shared fixtures in `helpers/` |

[Modules](docs/modules.md) maps screens to routes and action files.

## Test execution boundaries

Vitest has a pure `unit` project and a `database` project. The latter selects
functional integration, adversarial and generated database suites and serializes
all files against one guarded test database. Unit properties and fuzz checks do
not load database setup. Benchmarks use a separate opt-in configuration over the
same integration database and cannot run alongside domain suites.

Playwright selects only `tests/e2e/`, shares a dedicated seeded E2E database and
starts its own Next.js development server on port 3100. One worker, zero retries
and explicit fixtures preserve the shared-state boundary. Extra browser contexts
model terminals; held requests order browser operations and PostgreSQL advisory
waiters order server races. Business writes remain real.

Shared helpers live in `tests/helpers/`. fast-check runs seed-controlled
properties and minimizes failures; each database example rebuilds its fixtures.
Reports, counterexamples, screenshots, traces and benchmark JSON use ignored
`ci_results/`. CI jobs upload that root with seven-day retention. See
[Testing](docs/testing.md) for commands, budgets and regression coverage.


## Data relationships

```mermaid
flowchart LR
    U[users] --> S[sales]
    J[jornada] -->|creation and payment| S[sales]
    J --> CC[cash_count]
    U -->|counter or outgoing custodian| CC
    U -->|incoming handover operator| CC
    CC -->|recount of| CC
    S --> I[sale_items]
    I --> IC[sale_item_consumptions]
    IC --> V[supplies]
    I --> P[products]
    P --> R[recipes]
    R --> V[supplies]
    C[customer] --> S
    S --> D[debtors]
    C --> D
    J -->|created and collected| D
    U -->|collected by| D
    U --> B[bill]
    J --> B
    U --> Y[salary]
    J --> Y
    U --> M[savings_movement]
    J --> M
    G[savings_goal] --> GC[savings_goal_movement]
```

Sale items preserve their unit price, subtotal and recorded ingredient
consumption. Recipe edits do not change the stock restored for items with a
consumption snapshot. Recipes and supply costs remain current catalog data.
Accounts use `sales.source_type`.
Unpopulated guest ticket reservations are persisted in `setting` under
`TICKET_RES:<jornadaId>:<ticketNumber>` keys until consumed by the first sale,
released by token, expired after 15 minutes, or cleared on jornada closure.
Guest sales also carry the `ticketAccountId` UUID that identifies the account
independently of the ticket number.

Sales record creation separately from payment time, receiving jornada and
collector. Debt rows also record their creation and collection jornadas.
The cash cut attributes a collection to the jornada that received the money. Customer debt balance is
stored in `customer.currentBalanceCents` and updated by the actions.
See [Database](docs/database.md) for fields and constraints.

## Transactions and consistency

| Operation | Transaction boundary |
| --- | --- |
| `createSale` | Sale, items, stock, guest ticket reservation and customer/debt updates share one transaction under the active shift lock |
| `nextFreeSaleTicket`, `releaseTicketReservationAction` | Serialized per jornada with `pg_advisory_xact_lock`; reservations persist in PostgreSQL (`setting`) |
| Checkout, quantity change or cancellation | Eligibility checks and writes share a transaction. Quantity changes and cancellations also lock the sale row |
| `toDebt`, `payAccount` | Ownership checks, status changes and balance updates share the active shift transaction. Collection also locks sale/debt rows and validates the supplied confirmed total before writing |
| `addContribution` | Allocates available savings to a goal and updates `fundingStatus` under the savings pool lock |
| Analytics | Each result uses a `RepeatableRead` transaction. The timeout is 30 seconds |
| Shift opening and counts | Opening is serialized. Opening, interim, handover and closing records freeze denominations, server cash summary and tolerance under the shift lock. Closing rejects UNPAID sales under that same lock |
| Cash handover | Under the jornada advisory lock, verify current custody, lock the receiver user row, check active role/PIN and persistent account lockout, then append the immutable count and participant snapshots. The next custodian is derived from that committed row |
| Expenses, payroll and savings | Drawer transfers lock the open jornada before the savings pool; allocations and savings-funded expenses lock the savings pool. Expense writes across drawer and savings sources share the expense-ledger advisory lock (`acquireExpenseLedgerLock`). Linked goal, expense and receipt writes commit atomically |

[`lib/jornada-cash.ts`](lib/jornada-cash.ts) supplies both the live cash summary
and the expected amounts frozen inside count transactions. The PostgreSQL
`CASH_COUNT_IMMUTABLE` trigger rejects updates and deletes, including direct SQL.
Corrections insert a new INTERIM record referencing an earlier count in the same
open shift. Stored count CSV exports use those frozen snapshots; live reports
query a new database snapshot. See [Business rules](docs/business-rules.md).

### Cash custody and shift authority

Custody starts at `jornada.openedBy` and advances to the incoming operator on the
latest confirmed HANDOVER by ID. It is derived from immutable count rows rather
than stored in a mutable user/session field. Delivery requires the authenticated
custodian and `jornada.reconcile`. Reconciliation or closing permissions alone
do not authorize another user to deliver that custodian's cash.

The receiver selector returns only the IDs/names of other active STAFF or
SUPERVISOR accounts with PIN credentials. The owner uses password authentication
and is not an eligible PIN recipient. This does not restrict the owner's
opening, reconciliation or closing capabilities; closing is independent of
custody and still rejects unpaid accounts. Recipient confirmation does not
switch the signed-in operator or create a session for the recipient.

HANDOVER rows freeze both participants' IDs/names and attribute the difference
to the outgoing operator. PIN verification holds the receiver's account row lock
and shares persistent sign-in lockout; the PIN never enters saved count data or
idempotency hashes. Identical retries require current valid credentials but do
not transfer custody again. Both participants can read their saved receipts;
expected amounts and differences require `jornada.viewCash`.

`getJornadaCashSummary` adds accepted HANDOVER differences to the opening fund
and committed cash movements. This establishes each recipient's accepted cash
baseline without changing the opening amount or charging a previous shortage
again. Interim counts remain cumulative observations and do not change custody
or that baseline. The enum and participant migrations are separate so HANDOVER
is committed before its value appears in a database constraint.

`CASH_DENOMINATIONS` in `lib/cash-count.ts` supplies both form rows and server
validation. Coins start at 50 cents. This is an input rule, so stored historical
JSON and integer-cent payment calculations retain their existing precision.

## Browser state and refresh

Desktop and mobile POS views use the same actions. `usePosSaleQueue` queues
product taps sequentially, keeps pending optimistic rows with negative IDs
visible until their confirmed server records arrive, prunes retired optimistic
entries once committed or superseded by a newer server snapshot, and applies a
1-second cooldown to a product button after 3 consecutive taps. React
`useOptimistic` shows pending removals and quantity changes. Editing stays
disabled until pending additions complete and the server returns a real ID.

`AutoRefresh` maintains an authenticated `GET /api/events` SSE connection for
each visible dashboard tab. Server Actions publish domain topics through the
in-process broker after writes commit. The broker filters notifications using
each subscriber's permissions. Debt changes include bounded current-account
snapshots for open confirmations; other consumers request the affected data.

The client combines events over 120 ms and defers refreshes while promises
wrapped by `trackAction` are pending. Affected Server Components use
`router.refresh()`; client lists and pickers subscribe through `useTopicRevision`
or `useRealtimeTopics`. Critical debt snapshots bypass this deferral and update
open confirmations immediately. Connected idle dashboard tabs do not poll data.

The first connection resynchronizes the rendered snapshot. Hidden tabs close
their streams after ten seconds and catch up on return, including restoration
from the browser's Back/Forward cache. Reconnects replay missed topics or request
a full resync when the cursor is unavailable. Each stream has a 64 KiB output
limit. See [Operational synchronization and SSE](docs/realtime.md) for the
protocol, permission rules and single-process deployment limit.

Paginated lists share `usePaginationState` and `usePaginatedResource`. The first
stores route-local criteria in browser history and `sessionStorage`; the second
loads pages through POST Server Actions, ignores obsolete responses and handles
page clamping. Mutation handlers refresh their client-owned lists explicitly.
See [Pagination](docs/pagination.md) for the contract and consumer inventory.

Jornada owns its opening, interim, handover, closing and recount dialog above
the changing Today and history views.
A refreshed server response can change the active jornada without unmounting
the saved receipt; the operator dismisses it explicitly.

Jornada history subscribes to cash, shift and permission topics. Refreshes keep
the applied filters and current page without changing filter drafts. Recount
controls require `jornada.reconcile`.

Open debt confirmations apply current accounts directly from SSE. Changed notes
or amounts clear received cash and dismiss transfer confirmation. Snapshot reads
and publication are serialized after commit, with a maximum of 200 notes per
frame. Initial reads and reconnect recovery use authenticated, uncached
`GET /api/debts/:customerId`. Collection validates the supplied confirmed total
under row locks, independently of notification delivery.

`hasOpenJornada` and `getActiveJornadaWithStats` use `React.cache` to reuse work
within a server render. They do not cache business state across requests.

| State | Storage |
| --- | --- |
| Submenu, counter and user name UI state | `app-storage` in browser `localStorage` |
| Optional local terminal display label and printing preferences | `device-settings` in `localStorage` (`deviceName`, `receiptPrintMode`, `receiptPaperWidth`). Rehydrated after mount |
| Authorized terminal name, type and credential version | PostgreSQL `terminal`, managed by owner-authorized actions |
| List page, size, search, filters and tab | Route-local `history.state` and `sessionStorage` |
| Business CLABE, cash-count tolerance, receipt metadata/logo & LAN printer | PostgreSQL `setting` table, shared by terminals |
| CSV export | Reports are formatted in the browser; count history CSV is generated by an authorized Server Action |

The shared dashboard scroll viewport positions hidden form controls within its
bounds, preventing an outer document scrollbar across modules.
Desktop navigation starts at `lg`. Smaller screens use the bottom navigation;
Jornada appears in the user menu. Page pagination stays above the bottom
navigation when a list has multiple pages. Embedded pickers keep their controls
inside the picker.

`usePaginationFocus` retains the owning list or picker across responsive view
replacement. The dashboard content defines the page scope separately from the
sidebar; command pickers and popovers provide local scopes. Deferred focus
restoration lets nested Radix dialogs release their focus traps first.
[Testing](docs/testing.md#pagination-focus-regressions) lists regression cases
for pending requests, clamping, desktop size selectors and focus ownership.

Customer receipts use a shared 58/80 mm browser preview/print template or direct
ESC/POS over LAN TCP/9100 from the app server. Payment assigns a shared
`receiptCollectionId` to the collected sales; `R-<receiptCollectionId>` identifies
the receipt across reprints. A durable claim prevents repeated cash-drawer pulses.
Browser reports can also be printed or saved as PDF. Operational synchronization
uses unidirectional SSE (`GET /api/events`), while writes and reads use
conventional HTTP; there is no WebSocket service.

## Runtime and deployment

The runtime opens up to four PostgreSQL connections per application instance.
Development reuses the client through a global singleton. Runtime and Prisma CLI
use the Preview connection variables when `VERCEL_ENV=preview`. See
[Deployment](docs/deploy.md) for environment configuration.

`npm ci` generates the ignored Prisma client through `postinstall`.
`npm run build` applies migrations before building Next.js. The deployment
guidance covers Vercel and hosting on your own server. The repository has no application Docker setup or deployment CI workflow.
GitHub Actions runs five independent checks in the public repository for PRs
targeting `main`, pushes to `main`, and manual runs from `main`:
lint, all Vitest suites, a migration-backed production build, an
npm dependency audit, and full Playwright browser tests. Integration, build and
E2E each have a separate disposable PostgreSQL service and no deployment
credentials. Vitest and E2E upload `ci_results/` independently, including failure evidence.
E2E starts its own development server. Ordinary test failures block their job. See
[CI checks](docs/testing.md#continuous-integration).
A separate workflow mirrors public `main` to a configured private repository;
it does not depend on CI success and does not deploy.

The browser must reach the app server. The server must reach PostgreSQL.
The browser cannot queue sales while the server is unavailable.

The project has no packaged offline installer or integrated backup workflow.
Hosting locally does not add recovery when a connection fails.

## Scope

Statistics and reports are beta features. They describe paid sales, expenses,
salary payments, identified customers and current pending debts. Fiado has
collection timestamps. Ordinary payments record collection timestamps and
receiving shifts; date-based sales reports still group by sale creation time.

Forecasts, historical recipe profit, a complete cash flow ledger, bank
reconciliation, kitchen orders and kitchen display integration are outside the implementation.
For setup and checks, see [Getting started](docs/getting-started.md),
[Deployment](docs/deploy.md) and [Testing](docs/testing.md).
