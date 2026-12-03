# Database

[`prisma/schema.prisma`](../prisma/schema.prisma) defines the PostgreSQL schema.
Prisma 7 generates the client in `app/generated/prisma`, which Git ignores.
The [runtime client](../lib/prisma.ts) uses `@prisma/adapter-pg` with a maximum
of four connections per app instance.

## Runtime and migration connections

| Variable               | Reader                          | Purpose                                                |
| ---------------------- | ------------------------------- | ------------------------------------------------------ |
| `DATABASE_URL`         | Runtime client and demo seed    | Application queries and writes                         |
| `DIRECT_URL`           | `prisma.config.ts`              | CLI migrations, schema push and introspection          |
| `PREVIEW_DATABASE_URL` | Vercel Preview runtime and seed | Preview queries and writes                             |
| `PREVIEW_DIRECT_URL`   | Vercel Preview Prisma CLI       | Preview migrations, defaults to `PREVIEW_DATABASE_URL` |

Outside Vercel Preview, Prisma CLI loads `.env` through `dotenv/config` and uses
`DATABASE_URL` when `DIRECT_URL` is unset. Inherited shell settings take precedence. Next.js can
also load `.env.local`. Verify that app and CLI target the intended database.

In the documented Vercel/Supabase pattern, runtime uses a transaction pooler
(typically port 6543) and migrations use a session/direct connection (typically
5432). Use the provider's actual URLs. Both variables can point to the same
database locally.

`npm run build` applies `prisma migrate deploy` before building the app.
A missing DIRECT_URL can use the fallback, but a connection unsuitable for
migrations can still stop the build.

Restart the development server after changing connection settings. The
development singleton reuses its Prisma client across page refreshes.

## Models and relationships

| Model                    | Purpose and constraints                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                  | Login identity, current role, bcrypt password/PIN, PIN lookup HMAC and credential version. Referenced by sales, expenses, salaries, jornadas, savings and debt collectors |
| `installationState`      | Persistent one-time first-owner setup status; deleting user rows does not reopen setup                                                                                    |
| `rolePermission`         | Persisted capability override keyed by role and capability                                                                                                                |
| `terminal`               | Authorized browser name/type, token hash, active state and credential version                                                                                             |
| `terminalRequest`        | Browser link request, token hash, status, expiry and approved terminal reference                                                                                          |
| `terminalSession`        | Association between a staff session and the terminal that authenticated it                                                                                                |
| `securityAudit`          | Owner and security events with actor, subject, metadata and timestamp                                                                                                     |
| `authRateLimit`          | Persistent rate-limit state for authentication and terminal-link requests                                                                                                 |
| `customer`               | Name/phone/alias, registration/consumption dates and stored debt balance                                                                                                  |
| `products`               | Unique name, limited to 40 characters, current price, recipes and active flag (default true)                                                                              |
| `supplies`               | Stock, cost, unit and active flag (default true) for reversible deactivation                                                                                              |
| `recipes`                | Product/supply pair with quantity used. Composite primary key (productID, supplyID)                                                                                       |
| `sales`                  | Total, current status, source, customer, placing user and creation jornada; `paidJornadaId` and `collectedBy` preserve direct-payment receipt attribution                 |
| `sale_items`             | Product, integer quantity, historical unit price, subtotal and consumption snapshot flag                                                                                  |
| `sale_item_consumptions` | Historical per-unit supply quantity consumed for a sale item at creation                                                                                                  |
| `debtors`                | Unique saleID, customer, amount/status, creation time/jornada and collection time/jornada/employee                                                                        |
| `bill`                   | Expense amount/category/description/date, payment method, registering user and optional jornada                                                                           |
| `salary`                 | User, amount/date, period description (up to 65 characters), payment method and required jornada                                                                          |
| `jornada`                | Opening/closing users and times, status, opening/expected/counted cash and expected transfers                                                                             |
| `cash_count`             | Append-only opening/interim/handover/closing count, participant snapshots, cutoff, idempotency key, expected cash, difference, tolerance and cash summary                |
| `savings_movement`       | DEPOSIT/WITHDRAW amount (`balanceDirection`), versioned `operationDetails`, registering user and optional jornada |
| `savings_goal`           | Target, deadline, funding status and reservation movements                                                                                                                                |
| `savings_goal_movement` | Signed reservation movement. Deleted when its parent goal is deleted                                                                                                                |
| `setting`                | Shared key/value configuration with key primary key and update time                                                                                                       |

Many domain foreign keys use NoAction behavior. A referenced product may not
be deletable. The menu and inventory use reversible deactivation, preserving
recipes and historical references. Each product/supply pair can appear only once
in a recipe.

## Enums and required fields

| Enum                  | Values                        |
| --------------------- | ----------------------------- |
| `SaleStatus`          | UNPAID, PAID, DEBT, CANCELLED |
| `PaymentMethod`       | TRANSFER, CASH                |
| `JornadaStatus`       | OPEN, CLOSED                  |
| `SavingsMovementType` | DEPOSIT, WITHDRAW             |
| `GoalStatus`          | ACTIVE, COMPLETED, CANCELLED  |
| `CashCountType`       | OPENING, INTERIM, HANDOVER, CLOSING |

Sales, expenses and salaries use the PaymentMethod enum. Expense and salary
methods are required. `sales.payment_method` is nullable. New unpaid/debt sales
start without a method, and settlement assigns one. Cancellation can retain
the previous method, so cash cut queries also filter sale status.

`salary.jornadaId` and `debtors.createdJornadaId` are required.
`users.role` remains a nullable string, not a database enum. Supported values are
`ADMIN` (the unique owner), `SUPERVISOR` and `STAFF`; unknown values are rejected
by authentication. `TerminalType` supports `FIXED` and `MOBILE`, and
`TerminalRequestStatus` supports `PENDING`, `APPROVED`, `REJECTED` and `EXPIRED`.

## Money and historical data

PostgreSQL stores monetary amounts as `BIGINT` integer cents (`*Cents` columns)
and supply stock or recipe quantities as `BIGINT` integer milliunits
(`*Milliunits` columns, representing three decimal places of `supplies.measureUnit`).
Sale item quantities are integers. Item `unitPriceCents` and `subtotalCents` are
saved when a sale is created. Later menu price changes do not rewrite them.
Sale item ingredient consumption (`sale_item_consumptions`) is snapshotted at sale
creation when `sale_items.consumptionRecorded` is true; recipe definitions, supply
costs and names remain current data.

Server Actions convert stored `BigInt` values to safe integers at the application
boundary through `lib/scaled-values.ts`, keeping existing action field names. Recipe
costing, cash cuts and analytics aggregate with exact integer arithmetic
(`lib/monetary.ts`). Forms accept up to two decimal places for MXN and three for
supply quantities. Monetary CSV exports format pesos. Mobile POS
and debt dialogs calculate change in integer cents, and do not persist received
cash or change.

`customer.currentBalanceCents` is a stored value updated by debt actions, including
cancellation of an open debt. It is not a view recalculated from debtor rows.
[Business rules](business-rules.md) explains reconciliation limits.
Collection holds row locks on the selected sales and debt notes while comparing
their current sum with the supplied confirmed total and recording payment.
SSE publishes the current accounts only after commit. The broker keeps
notification state in process memory.

## Date semantics

| Fields                                                       | Storage and interpretation                                                                                                              |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `sales.createdAt`                                            | Timestamp(6). Analytics groups dates in America/Mexico_City                                                                             |
| `bill.date`, `salary.payDate`                                | Nullable calendar dates without time of day                                                                                             |
| `debtors.createdAt`, `debtors.paidAt`                        | Timestamp(6). Debt collection time; `paidJornadaId` and `collectedBy` are null until collection                                         |
| `sales.paidAt`, `sales.paidJornadaId`, `sales.collectedBy`   | Direct payment time, receiving jornada and authenticated collector |
| `customer.lastConsumption`, `registeredDate`                 | Nullable calendar dates                                                                                                                 |
| Jornada times, savings times/deadlines and user registration | DateTime. Defaults/nullability are defined in the schema                                                                                |

`cash_count.cutoffAt` is a Timestamp(6) assigned after acquiring the jornada
lock. It identifies the consistent cash snapshot saved with the count.

Direct payment records the paid timestamp, receiving jornada and authenticated
collector on the sale while retaining `placedBy` as its original sales
attribution. Debt collection preserves the sale's original date/jornada and
records the received payment time, jornada and employee on the debtor row,
mirroring that metadata onto the paid sale. The debtor row remains the canonical
source for debt receipts, and cash queries exclude debt-linked direct sales. Sales
analytics based on dates still filter by sale creation time, not collection time,
and cannot reconstruct historical balances.

The POS today query uses Mexico City day boundaries and includes unpaid sales
in the active shift across midnight.

## Collection and cash-count schemas

### Sale payment metadata

| Field | SQL / Prisma type | Rule |
| --- | --- | --- |
| `paidAt` | nullable `TIMESTAMP(6)` / `DateTime?` | Server payment timestamp; original `createdAt` remains unchanged |
| `paidJornadaId` | nullable `INTEGER` / `Int?` | Receiving jornada, FK to `jornada.id`; direct-receipt queries use `sales.jornadaId` when null |
| `collectedBy` | nullable `INTEGER` / `Int?` | Authenticated collecting user, FK to `users.id`; separate from `placedBy` |
| `receiptCollectionId` | nullable `UUID` / `String?` | Shared payment identifier for all sales collected together; the receipt folio is the full `R-<UUID>` |
| `receiptDrawerClaimedAt` | nullable `TIMESTAMP(6)` / `DateTime?` | Durable claim recorded before a cash-drawer TCP write; one claim per collection |

Receiving-jornada and receipt-collection lookups have `sales_paidJornadaId_idx`
and `sales_receiptCollectionId_idx`. Collection FKs use NO ACTION on update/delete.
Payment actions set the time, receiving shift, collector and collection UUID in
their transaction; caller input cannot assign another collector. Date-based
sales reporting uses `createdAt`.

Old payments can retain a null collection UUID. Printing does not invent a UUID
for those rows. The drawer claim updates all paid cash sales in one collection,
including sales omitted from a partial reprint. A failed or uncertain TCP write
does not clear the claim.

### Immutable `cash_count`

| Field | SQL / Prisma type | Rule |
| --- | --- | --- |
| `id` | `SERIAL` / `Int` | Primary key |
| `jornadaId`, `operatorId` | `INTEGER` / `Int` | Required shift and authenticated counter |
| `type` | `CashCountType` | OPENING, INTERIM, HANDOVER or CLOSING |
| `incomingOperatorId` | nullable `INTEGER` / `Int?` | Required for HANDOVER; a distinct receiving user, FK to `users.id` |
| `outgoingOperatorName`, `incomingOperatorName` | nullable `VARCHAR(50)` / `String?` | Participant name snapshots for HANDOVER, including unnamed accounts |
| `cutoffAt` | `TIMESTAMP(6)` / `DateTime` | Server cutoff after acquiring the shift lock |
| `denominations` | `JSONB` / `Json` | Validated `{kind, valueCents, quantity}` entries, integer cents and quantities |
| `note` | nullable `VARCHAR(1000)` / `String?` | Required outside saved tolerance and for a recount |
| `recountOfId` | nullable `INTEGER` / `Int?` | Self-reference to a prior OPENING, INTERIM or HANDOVER count in the same open jornada; the new row is INTERIM |
| `requestId` | `UUID` / `String` | Unique retry key, normalized to lowercase before hashing |
| `payloadHash` | `VARCHAR(64)` / `String` | SHA-256 binds normalized input to type, operator and jornada context |
| `countedAmountCents`, `expectedAmountCents` | `BIGINT` / `BigInt` | Physical count and server-calculated expected cash |
| `differenceCents` | `BIGINT` / `BigInt` | Counted minus expected cash |
| `toleranceCents` | `BIGINT` / `BigInt` | Configuration frozen at cutoff |
| `cashSummary` | `JSONB` / `Json` | Cash/transfer component snapshot in integer cents |

Shift, outgoing/incoming operator and recount FKs use RESTRICT on update/delete. Lookup indexes
cover `(jornadaId, cutoffAt)`, `(operatorId, cutoffAt)` and `(type, cutoffAt)`;
`requestId` has a unique index. History uses cutoff/ID ordering. Custody starts with `jornada.openedBy` and
uses the incoming operator of the latest HANDOVER by ID; there is no separate
mutable custody record. The handover check constraint requires distinct
participants and no recount reference on HANDOVER rows, and keeps participant
snapshot fields null on other count types. Application validation enforces
active STAFF/SUPERVISOR receiver eligibility and PIN confirmation.

The SQL function `prevent_cash_count_mutation()` and the
`CASH_COUNT_IMMUTABLE` BEFORE UPDATE OR DELETE trigger raise SQLSTATE `55000`.
This protects Prisma and direct SQL row writes. Corrections insert a linked
INTERIM record and never rewrite the original count or opening fund.
Input validation, permissions and same-open-shift recount eligibility are
server-action rules; Prisma types alone do not enforce them.

The application accepts bill values of 2000/5000/10000/20000/50000/100000 cents
and coin values of 50/100/200/500/1000/2000 cents. New counts reject smaller
coins, including zero-quantity rows. The catalog is an application rule; this
change requires no schema migration and preserves stored historical JSON.

Only authorized view-cash results include expected amount, difference, tolerance,
result and summary. STAFF receives their own counted denomination receipts.
Supervisor summaries mask payroll and private savings components. Stored JSON
is server data and must be filtered before serialization to clients.

## Accounts, indexes and settings

Accounts use `source_type` strings: `MESA_<n>`, `CL- <customerId>`, `VL-<n>` and `VENTA_LIBRE`.
The field is limited to 30 characters and is not unique. There is no separate
account table. Guest sales store a `ticketAccountId` UUID shared by sales on the
same open ticket. Empty reservations live in `setting` under
`TICKET_RES:<jornadaId>:<ticketNumber>` keys.

User email and username are nullable and unique. Multiple NULL values are
allowed for each field.

Indexes cover sale jornada and customer/date, sale item sale/product, debt
customer/status and creation/collection jornadas, bill/salary jornada, jornada
status/open time, savings jornada/date and `savings_goal_movement` `goalId`. A partial unique
index (`jornada_one_open_idx`) allows at most one `OPEN` jornada at a time.

`cash_count` stores denomination quantities as JSON and all monetary snapshots
as integer cents. `requestId` is unique and `payloadHash` binds an idempotent
retry to its original jornada, operator, type and payload. PostgreSQL rejects
UPDATE and DELETE on cash counts; foreign keys use RESTRICT so linked jornadas,
operators and prior recounts cannot be removed. Opening, interim, handover and
closing counts are saved atomically with their cutoff and server cash snapshot.
Accepted HANDOVER differences adjust subsequent expected cash; the original
opening amount stays unchanged.

Shared CLABE is stored under the `CLABE` key and the count tolerance (integer
cents, default zero) under `CASH_COUNT_TOLERANCE_CENTS` in `setting`. Server
actions allow every authenticated role to read CLABE and only ADMIN to edit it.
The table also stores ephemeral
`TICKET_RES:<jornadaId>:<ticketNumber>` guest ticket reservations. Authorized terminal names and types live in `terminal`; optional browser display
labels stay in `localStorage`. The `AUTH_LOCKOUT:<userId>` keys hold
failed login and handover PIN attempts for known accounts.

CRM name sorting uses the PostgreSQL ICU collation `comal_customer_name_es`,
with the customer ID as a tie-breaker. Lines in the same guest account share
a ticket UUID.

## Test database boundaries

Vitest's `database` project and standalone benchmarks share the guarded
integration test database. `tests/helpers/database.ts` resets rows in dependency
order, using TRUNCATE for immutable cash-count fixtures without disabling their
trigger. Property and fuzz checks rebuild fixtures for every generated example
and shrinking attempt. Never run benchmarks beside any other suite on that database.

Playwright uses a separate E2E database and
`tests/helpers/e2e-seed.ts`. Both database runners call the common readiness gate
in `tests/helpers/test-db-gate.ts` and reject names without a `_test` or
`_test_e2e` suffix before deleting data. Pure tests do not connect to PostgreSQL.
Both fixture paths clear all business and printer settings. Browser expense
history uses the preceding business calendar day at UTC midnight.
See [Testing](testing.md) for environment precedence, analytics localhost guards,
schema setup and the populated-database warning.

## Schema maintenance

The committed migrations are intended only for fresh installations on an empty
database.

| Task                  | Command or source                                                                     |
| --------------------- | ------------------------------------------------------------------------------------- |
| Development migration | `npx prisma migrate dev` against the development database                             |
| Deployment            | `npx prisma migrate deploy` applies committed migrations                              |
| Test schema           | `npm run test:setup` applies the schema and custom SQL to isolated test databases     |
| Demo data             | `prisma/seed.ts` destructively replaces domain data in DATABASE_URL                   |
| Sequence repair       | `prisma/sequence_fix.ts` resets selected ID sequences manually. Build does not run it |

Apply the committed migrations to install the schema, Spanish collation, unique
indexes, installation constraints and cash-count immutability trigger.
When using `prisma db push` for tests, also apply the custom SQL;
[Testing](testing.md) lists the commands.

`prisma/migrations/` records schema history.
[CHANGELOG.md](../CHANGELOG.md) records application changes.

## Savings ledger

Savings data uses `savings_movement`, `savings_goal` and `savings_goal_movement`,
alongside `bill.jornadaId` for savings-funded expenses.

| Field | Role |
| --- | --- |
| `savings_movement.amountCents` | Positive amount entering or leaving savings; internal allocations write no pool movement |
| `savings_movement.balanceDirection` | `DEPOSIT` for incoming cash; `WITHDRAW` for money leaving savings. Receipts distinguish spending from drawer returns |
| `savings_movement.operationDetails` | Versioned operation receipt with UUID, operation type, goal ID/name, purpose and optional expense ID |
| `savings_movement.registered_by` | Authenticated user foreign key; omitted from savings history |
| `savings_movement.jornadaId` | Source or receiving jornada for drawer deposits and returns; null for savings-funded expenses |
| `savings_goal.fundingStatus` | `ACTIVE` or `COMPLETED` based on reserved plus spent money; `CANCELLED` when cancelled and released |
| `savings_goal.movements` | Prisma relation to the goal's `savings_goal_movement` rows |
| `savings_goal_movement.balanceChangeCents` | Signed reservation change: positive for allocation, negative for spending, return or release |
| `savings_goal_movement.operationDetails` | Versioned receipt containing operation identity, links and optional note |
| `bill.jornadaId` (savings expenses) | Null, so savings-funded bills do not deduct drawer cash; the receipt links the `bill.id` |

Receipts use the format `comal-savings-v1/<type>/<requestId>/<json>`. Deposits,
spending and drawer returns insert a `savings_movement` row; operations targeting
a goal also insert a signed `savings_goal_movement` row, while allocations and
cancellation releases insert only `savings_goal_movement`.

Savings mutations serialize under PostgreSQL advisory lock namespace `290002`
(`acquireSavingsPoolLock`) so receipt lookup, balance checks and ledger writes
commit atomically. Savings-funded and drawer-funded expense creation also share
advisory lock namespace `290003` (`acquireExpenseLedgerLock`) to enforce the
global bill total limit. Request UUIDs and bill or goal links inside
`operationDetails` are enforced by the application rather than unique columns or
foreign keys.
