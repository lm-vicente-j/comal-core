# Technical notes

Use [Architecture](ARCHITECTURE.md) to find the relevant code,
[Business rules](docs/business-rules.md) to understand its behavior, and
[Action reference](docs/actions.md) to check function contracts.

## Working on a change

1. Follow [Getting started](docs/getting-started.md). Install locked dependencies
   with `npm ci`. Its `postinstall` script generates the Prisma client.
2. Find the page, manager component and action file in [Modules](docs/modules.md).
3. Keep the change within the requested scope. Preserve names, dependencies,
   folders and technologies unless the requirement explicitly calls for a change.
4. For schema work, edit `prisma/schema.prisma` and create a migration with
   `npx prisma migrate dev` against a development database. Include the migration
   with the change.
5. Use the existing Server Actions in `lib/actions/`. Validate incoming values
   and derive employee attribution from `auth()`.
6. Check the required owner authority or capability in the action. A page guard
   or hidden navigation link does not authorize a server write.
7. Update desktop/mobile views and navigation where the behavior requires it.
   Route access is defined in `lib/permissions.ts`.
8. Run the relevant [checks](docs/testing.md) and update the affected
   documentation and changelog.

Use focused commits with the `module(type): Concise description.` format, and
keep package and lockfile versions synchronized when the application version
changes.

## Action contracts

Shared Zod schemas live in `lib/actions/schemas.ts`. Actions validate selected
fields with `pick`, `omit` or dedicated input objects. Sales and debt actions
validate their main inputs. Savings and jornada use their own guards.
Paginated list actions use the server-safe `lib/pagination` contract and
`createPaginationSchema` for normalization, typed filters and allowlisted sorting.
A TypeScript signature alone does not validate a runtime value.

Mutation Server Actions return the standardized `ActionResult<T>` contract
(`{ success: true, data? }` or `{ success: false, error, fieldErrors?, data? }`)
from `lib/action-result.ts`. Paginated reads return
`ActionResult<PaginatedResult<T>, PaginationError>`, with record counts separate
from monetary summaries. Client list reads use POST
Server Actions; history/session storage retains navigation state without query
parameters. See [Pagination](docs/pagination.md) for the consumer inventory,
exceptions, limits and migration rules. Non-list analytics aggregates and full
exports retain `AnalyticsResult<T>`.

Publish domain topics through `lib/realtime/broker.ts` only after a successful
write or transaction commit. Failed validation and rolled-back transactions
must emit no notification. Use Server Actions for mutations and list reads.
Debt mutations call `publishDebtChange` after commit to serialize current-account
snapshots and publication. SSE carries domain topics and up to 200 current debt
notes; open payment dialogs apply those snapshots immediately. Authenticated,
uncached `GET /api/debts/:customerId` provides initial and recovery reads.

`AutoRefresh` refreshes Server Components when a topic affects the layout or
active route. Give client lists and pickers explicit topics through
`useTopicRevision` or `useRealtimeTopics`. Disabled pickers do not fetch in the
background. Wrap action promises with `trackAction` when refreshes must wait for
them; `subscribeActionsIdle` drains pending refreshes when the counter reaches
zero. Critical debt snapshots bypass action deferral. After a local mutation,
call the affected list's `refresh()`;
`router.refresh()` alone does not reload client-owned pages. See
[Operational synchronization and SSE](docs/realtime.md).

Convert Prisma `BigInt` cent and milliunit columns to safe integers with
`lib/scaled-values.ts` and serialize dates before passing them to Client
Components. Monetary, recipe cost and analytics aggregations use exact integer
arithmetic (`lib/monetary.ts`). [Database](docs/database.md) documents these
boundaries.

## Accounts and cash shifts

Build and read `sales.source_type` through `lib/pos-source.ts`:

| Value | Meaning |
| --- | --- |
| `MESA_<n>` | Table account |
| `CL- <customerId>` | Registered customer account |
| `VL-<n>` | Open guest ticket |
| `VENTA_LIBRE` | Settled guest sale |

A product tap normally creates a sale record. Guest sales share a ticket UUID.
Checkout submits the selected sale IDs and confirmed total. One account payment
may settle several records, so record count is not ticket count or customer visits.

Use `getJornadaCashSummary` in `lib/jornada-cash.ts` for the live cut and closing
amounts. Use `paidSalesForJornadaWhere` for direct-receipt attribution, including
legacy sales with a null receiving jornada. A debt collection belongs to the
jornada receiving the money and must not also count as a direct sale.

Count inputs use `CashCountInput` and `parseCashCountInput` in `lib/cash-count.ts`.
Use the shared `CASH_DENOMINATIONS` catalog for the form and validation; its
lowest value is a 50-cent coin. Do not round payment or expected-cash amounts
to match the physical denomination limit.
Keep count snapshots and cash movements under the same jornada advisory lock.
Saved counts are immutable in PostgreSQL; corrections insert a linked INTERIM
record. Never add edit/delete actions or change the original opening fund.
Disposable fixture resets explicitly TRUNCATE `cash_count` before deleting
parents; do not disable its trigger or use this reset on application data.
HANDOVER counts freeze both participants and require the incoming staff PIN under
the persistent account lockout. The current custodian delivers; accepted
differences adjust subsequent expected cash without changing the opening fund.
Only active STAFF/SUPERVISOR accounts with PIN credentials may receive a handover.
The owner retains opening, counting and closing authority regardless of custody;
confirmation does not change either operator's session.
Savings deposits reduce expected drawer cash, and returns to the drawer increase it. Spending from savings creates a CASH bill with a null `jornadaId`, reducing only savings. `readSavingsCashFlow` and `readNetSavingsCashOut` in `lib/savings-accounting.ts` calculate drawer cash flow for cuts and bounds checks. `operationDetails` stores versioned receipts with UUID idempotency keys and goal or expense links; see [Savings ledger](docs/database.md#savings-ledger).
See [Business rules](docs/business-rules.md#5-jornadas-and-cash).

## Authentication, settings and UI

The shared `app/auth.config.ts` JWT callback uses Prisma to read the current
user activity and role on each session check. The proxy runs on the Node.js
runtime. Keep bcrypt, role-aligned credential verification and failed-attempt
lockout in `lib/auth.ts`, `lib/auth-credentials.ts` and `lib/auth-lockout.ts`,
and route/role helpers in `lib/permissions.ts`.

Every authenticated role can read CLABE; only ADMIN can edit it. Open transfer
dialogs reload it after settings notifications. `getSettings` returns full
settings only to ADMIN; other roles receive CLABE and defaults for other fields.
Business settings use `setting` and `lib/actions/settings.ts`: `CLABE` and
`CASH_COUNT_TOLERANCE_CENTS` (integer cents, zero by default). Partial updates
preserve omitted settings. `setting` also stores ephemeral
`TICKET_RES:<jornadaId>:<ticketNumber>` guest ticket reservations and
`AUTH_LOCKOUT:<userId>` failed-attempt counters for known accounts. Authorized terminal names and types live in the PostgreSQL `terminal` table.
`lib/device-settings.ts` stores only an optional browser display label in
`localStorage`.

The login authorization dialog reads only the current browser's terminal type
through `getBrowserTerminalAccess`; credential and session checks remain on the
server. Keep shared sign-in geometry stable across Owner, Fixed and Mobile.

Keep interface text in Spanish. Desktop navigation appears at the `lg` breakpoint and above, with matching tile dimensions across root modules and submodules; smaller screens use the bottom navigation and Menu sheet. In both views, **Ajustes** groups **General** (`/admin/settings`) and **Access** (`/admin/access`) for the owner.
Use the shared `DataPagination` for lists. Below `lg`, its page controls stay
above the bottom navigation and disappear for empty or single-page results.
Embedded pickers use `placement="inline"`. Keep Jornada in the mobile user menu
and the desktop banner. See [Pagination](docs/pagination.md) for list state and
the exceptions for operational snapshots and full exports.

`usePaginationFocus` tracks the list or picker that owns pagination focus.
Keep the dashboard scroll viewport positioned with `relative` so hidden form
controls cannot extend the outer document. Keep `data-pagination-focus-scope`
on the dashboard content, excluding the
sidebar. Restoration waits for nested dialogs to close and cancels when its
scope is removed or the route changes. Use the documented
[focus regression cases](docs/testing.md#pagination-focus-regressions) to check
pending requests, resizing and outside interaction.

## Table compiler boundaries

The four components owning TanStack Table v8 instances use function-level
`"use no memo"` directives. Its mutable table API is incompatible with automatic
memoization. This temporary integration boundary preserves updates without
turning off the incompatible-library lint rule for other code. The current
linter still reports this known API despite the opt-out, so each table owner
acknowledges that diagnostic at the call site only. Revisit the
boundary when upgrading to a compiler-compatible table API; do not manually
memoize table-derived values while the mutable adapter remains in use.
See [React's third-party integration guidance](https://react.dev/reference/react-compiler/directives/use-no-memo).

## Test scope and regression quality

Choose a folder by purpose: `tests/unit/`, `integration/`, `property/`, `fuzz/`,
`adversarial/`, `e2e/` or `benchmarks/`. Keep reusable fixtures, generators,
authentication, readiness checks and scheduling barriers in `tests/helpers/`.
Generated pure files use `*.unit.test.ts`; generated database files use
`*.integration.test.ts`. Browser adversarial cases use `*.adversarial.spec.ts`
inside `tests/e2e/`.

Vitest's `unit` project must run without a database. Its `database` project uses
real PostgreSQL and runs all selected files sequentially across suite types.
Use the [suite commands](docs/testing.md#test-folders-and-commands) to select
checks. Benchmarks share that database and must execute separately.

Tie regressions to a business rule or observable UI behavior. Assert exact action
results and persisted state. Fuzz one invalid field in an otherwise-valid input,
include valid controls, and account for schema normalization such as trimming.
Use independent integer-cent accounting oracles rather than calling the same
implementation for both the expected and actual result.

Generated database checks reset fixtures inside each property execution,
including shrinking. Respect the standard and intensive budgets, record the
seed/path and replay one named property. Concurrency tests observe real
PostgreSQL waiters or retain an actual browser request before a competing
operation; always release barriers and drain pending work in `finally`.

Authentication setup owns the successful owner browser login. Tag POS cases
`@desktop-only` or `@mobile-only` when project selection differs; cases with
explicit viewport loops run once in the desktop project. Preserve distinct role,
breakpoint, payment and legacy-data coverage. Restore permissions and jornada
state, release fixture reservations, and close extra contexts after failures.
Never disable immutable-count triggers for cleanup.

Regression assertions remain ordinary blocking tests. Confirmed debt totals,
live count history, recount permissions and CLABE visibility have eleven
parameterized scenarios. Do not hide failures with expected-failure annotations,
skips or retries. The three-terminal debt test requires open confirmations to
update within two seconds of a persisted remote write. Response-loss coverage
requires a committed collection to disable or dismiss confirmation; operations
that did not commit must remain retryable.

Keep performance benchmarks in the benchmark runner. Use bounded waits for
observable synchronization contracts. Source-text checks in older
adversarial files need equivalent runtime coverage before retirement. Reports,
captures, traces and minimized counterexamples belong in ignored `ci_results/`,
which is excluded from lint and TypeScript discovery and uploaded by CI.

## Keeping documentation current

| Change | Documentation to review |
| --- | --- |
| Route, screen or navigation | `docs/modules.md` |
| List contract, navigation state or pagination controls | `docs/pagination.md` |
| Validation, payments, stock or cash rules | `docs/business-rules.md` |
| Exported action/helper, signature, permission or result | `docs/actions.md` |
| Model, enum, relation or database connection | `docs/database.md` |
| Login, session or route access | `docs/auth.md`, `docs/middleware.md` |
| Runtime boundary, transaction or browser state | `ARCHITECTURE.md` |
| Environment, scripts, seed or onboarding | `README.md`, `docs/getting-started.md` |
| Test runner or platform requirements | `docs/testing.md` |
| Build or deployment | `docs/deploy.md` |
| Pull request workflow, versioning or release process | `CONTRIBUTING.md` |
| Notable change | `CHANGELOG.md` under `Unreleased` |

Describe action checks separately from UI controls. Link to the source and
state known limits. Do not describe a proposed feature as implemented.

For documentation work, check local links, anchors, source paths, exported
action coverage and `git diff --check`. Database tests are unnecessary for prose
changes. Build applies migrations to the selected database.

The changelog follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Keep dated checkpoints and commit links intact, with the newest entries first.
No release tags have been published yet; the pre-release version in `package.json`
does not establish a published release or release date. Starting with `1.0.0`,
follow the Semantic Versioning and release checklist in
[CONTRIBUTING.md](CONTRIBUTING.md#versioning-and-releases).
