# Action and helper reference

This reference lists the exported functions in `lib/actions/` and the helpers
used by the application. Domain functions are Server Actions, not REST endpoints.
The linked source contains the full TypeScript signatures.

**Session** means `auth()` must return a user. **Owner** means an action requires
the unique `ADMIN`. **Capability** means it checks the current role permission.
Page permissions are separate. Mutation Server Actions return
the standardized `ActionResult<T>` shape (`{ success: true, data? }` or
`{ success: false, error, fieldErrors?, data? }`) defined in
[action-result.ts](../lib/action-result.ts). Read queries return their domain
types; paginated reads use `ActionResult<PaginatedResult<T>, PaginationError>`.
See [Pagination](pagination.md) for the shared POST input/result contract,
navigation state, limits and audited exceptions.
[Business rules](business-rules.md) explains state changes and known limits.

Monetary inputs and outputs use safe integer cents, even when a field is named
`amount`, `price` or `unitCost`. Supply quantities use integer milliunits;
sale item quantities are whole counts. Forms handle conversion to display units.

## Authentication: [auth_action.ts](../lib/actions/auth_action.ts)

| Function                     | Input, result and effect                                                                                                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `login(prevState, formData)` | Public form action. Owner email/password or staff six-digit PIN credentials. The server derives role and fixed/mobile mode from the account and authorized terminal. Redirects successful login to `/pos`; failures return an error |
| `logout()`                   | Signs out and redirects to `/login`                                                                                                                                                                                                 |

First-owner setup uses `getSetupStatus()` and `createInitialOwner(formData)` in
[`setup.ts`](../lib/actions/setup.ts). It requires the server-only installation
secret, creates the sole owner only when persisted first-installation state
allows it, and does not create a session. Terminal linking and management are in
[`terminal.ts`](../lib/actions/terminal.ts): browser requests expire after ten
minutes and can be approved, listed, renamed, retyped or revoked. Role
permission reads/writes live in [`security.ts`](../lib/actions/security.ts) and
are owner-only.

`getBrowserTerminalAccess()` in `terminal.ts` is a public, cookie-scoped read.
It returns `ActionResult<{ type: "FIXED" | "MOBILE" | null }>` for the active
terminal matching this browser's HttpOnly token hash. It neither authorizes a
terminal nor returns identifiers/tokens, and does not replace login checks.
The login client uses it to open the authorization dialog before staff sign-in.

### Role permissions: [security.ts](../lib/actions/security.ts)

| Function | Authorization | Input and result |
| --- | --- | --- |
| `getRolePermissions(role)` | Owner | Validates the role and returns role defaults with persisted overrides; fixed staff capabilities retain their defaults. |
| `saveRolePermissions(role, updates)` | Owner | Accepts a nonempty partial capability/boolean map for STAFF or SUPERVISOR, validates every delegable capability, then saves overrides and a security audit event in one transaction. ADMIN permissions cannot be edited. |

### Browser authorization: [terminal.ts](../lib/actions/terminal.ts)

| Function | Authorization | Input and result |
| --- | --- | --- |
| `requestTerminalLink()` | Public; current browser cookies | Reuses an unexpired pending browser request or creates a ten-minute request subject to persistent IP throttling. An already authorized browser cannot request another link. Returns request ID and expiry. |
| `getTerminalLinkStatus(requestId)` | Public; matching browser request cookie | Returns request status and expiry. An approved, unexpired request for an active terminal installs the authorization cookie and returns terminal ID/name/type. Expired polling does not revoke an already authorized terminal. |
| `listTerminalRequests()` | Owner | Expires pending requests past their deadline and returns up to 100 pending request summaries, newest first. |
| `approveTerminalRequest(requestId, name, type)` | Owner | Validates UUID, a trimmed 1–80 character name and FIXED/MOBILE type; locks the pending request and atomically creates the terminal, approves the request and records an audit event. |
| `listTerminals()` | Owner | Returns authorized-terminal summaries ordered by active status and name, without credential hashes. |
| `updateTerminal(id, data)` | Owner | Updates a nonempty name/type patch. A type change increments credential version; a name-only change preserves existing sessions. Changes are audited. |
| `revokeTerminal(id)` | Owner | Validates UUID, deactivates the terminal, increments credential version, rejects approved linking requests and records an audit event atomically. |

## Sales: [sales.ts](../lib/actions/sales.ts)

All functions require a session. Unauthenticated history queries return `[]`.

| Function                                                                                                                               | Input, result and effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createSale(sale_items, status, source_type, customerID, paymentMethod = "CASH", reservationToken?, ticketSaleIds?, ticketAccountId?)` | Items contain product ID and quantity. Reads prices from the database and writes the sale, stock, guest ticket reservation and customer/debt changes in one transaction. Uses the reservation token for a new guest ticket and the ticket account ID or existing sale IDs to identify an open ticket. Returns `ActionResult` with `data: { saleId, ticketAccountId? }`                                                                                                                                                                                                                                  |
| `nextFreeSaleTicket()`                                                                                                                 | Requires an OPEN jornada. Serialized with a PostgreSQL transaction-scoped advisory lock; persists a 15-minute reservation in `setting` and returns `ActionResult<{ sourceType, reservationToken }>`. First `createSale` atomically consumes the reservation                                                                                                                                                                                                                                                                                                                                             |
| `releaseTicketReservationAction(sourceType, reservationToken)`                                                                         | Requires an OPEN jornada, a valid canonical `VL-<n>` source, and matching `reservationToken`. Releases an active reservation only when no UNPAID sales exist on that ticket (`TICKET_HAS_SALES` / `RESERVATION_MISMATCH` / `INVALID_INPUT`). Returns `ActionResult`                                                                                                                                                                                                                                                                                                                                     |
| `closeAccountAction(sourceType, paymentMethod = "CASH", saleIds, expectedTotal)`                                                       | Requires selected sale IDs and their confirmed total. Pays those UNPAID records in the active jornada and moves settled guest sales to `VENTA_LIBRE`. Returns `ActionResult<{ count, paidAt, saleIds, jornadaId, collectorName, receiptCollectionId }>` or failure with `NO_SALES_TO_CLOSE`, `DIFFERENT_JORNADA`, or `SALES_CHANGED` |
| `getSalesHistory()`                                                                                                                    | Returns all sales, newest first, with numeric totals and item record counts. Staff roles receive limited customer fields and user ID/name. The owner receives customer details and user directory fields. User credential hashes are never returned                                                                                                                                                                                                                                                                                                                                                     |
| `getTodaySalesHistory()`                                                                                                               | Returns today's sales and open UNPAID sales for the active jornada whose status is not CANCELLED using the business timezone (America/Mexico_City), with selected relations, serialized dates and safe-integer cent totals. No pagination                                                                                                                                                                                                                                                                                                                                                               |
| `cancelSaleAction(saleId)`                                                                                                             | Cancels the sale, locks affected supplies, restores stock using the item's recorded consumption snapshot (or current recipes when `consumptionRecorded` is false), and refreshes the affected sales, catalog and customer views after commit. PAID sales are immutable for every role, including the owner (`CANNOT_CANCEL_PAID_SALE`). Cancelling DEBT sales requires owner authorization. Sales in a closed jornada cannot be cancelled. An open debt is also cancelled and removed from the customer's balance. Returns `ActionResult`                                                               |
| `updateSaleQuantity(saleId, quantity, productId)`                                                                                      | Adjusts quantity, locks affected supplies, updates stock using the item's recorded consumption snapshot (or current recipes when `consumptionRecorded` is false), recalculates totals, and refreshes the affected sales, catalog and customer views after commit. Requires a positive integer quantity; invalid quantities return INVALID_INPUT. PAID sales are immutable for every role, including the owner (`CANNOT_MODIFY_PAID_SALE`). Modifying DEBT sales requires owner authorization. Sales in a closed jornada, cancelled sales and collected debts cannot be modified. Returns `ActionResult` |

Sale creation, cancellation and quantity edits refresh `/pos`, `/admin/inventory`,
`/admin/menu` and `/admin/jornada` after commit. Customer sales also refresh
`/admin/crm`; `/debtors` is refreshed only when debt records change.

Direct PAID creation and `closeAccountAction` set `paidAt`, `paidJornadaId` and
`collectedBy` on the server after acquiring the active jornada lock. Creation
fields remain unchanged. Debt collection mirrors its canonical debtor metadata
onto the sale; direct-receipt queries exclude debt-linked sales.

Edits and cancellations lock the originating jornada before the sale. Legacy
debt sales use `debtors.createdJornadaId` when `sales.jornadaId` is absent.
A closed origin returns `JORNADA_CLOSED`; a concurrent change of origin returns
`SALES_CHANGED` without changing the sale. Customer balance validation and
updates hold the customer row lock.

## Debts: [debts.ts](../lib/actions/debts.ts)

All functions require a session. Mutation callers select sale IDs. Amounts come
from the database.

| Function                                       | Input, result and effect                                                                                                                                                                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `getAllDebtors(options)`                       | Authenticated POST list of customers whose debt rows and linked sales both have DEBT status. Returns the common paginated result with minimal DTOs, stable name/ID ordering, page-scoped aggregation and explicit errors                               |
| `getDebtsSummary()`                            | Returns totalAmount, activeDebtors and todayPayments using database sums and counts. Requires matching sale/debt statuses. Uses zeros without a session or after a caught query failure                                                                |
| `getCustomerDebtAccounts(customerId)`          | Returns `ActionResult<CustomerDebtAccount[]>` for the customer's DEBT rows linked to DEBT sales. Validates customerId and requires a session                                                                                                           |
| `getSaleOrderItems(saleId)`                    | Returns `ActionResult<SaleOrderItem[]>`. Validates saleId and requires both the sale and its debt row to have DEBT status                                                                                                                              |
| `getDebtorHistory(id)`                         | Returns `ActionResult` containing one debtor row or null. Invalid IDs and authorization/query failures return a failure result                                                                                                                         |
| `toDebt(customerId, sales, expectedTotal?)`    | Requires an OPEN jornada. Converts selected UNPAID sales and records debt creation time/jornada. Returns `ActionResult` (`JORNADA_CLOSED` for a selection from a closed shift or `SALES_CHANGED` when a supplied total no longer matches)              |
| `payAccount(customerID, sales, paymentMethod, expectedTotal?)` | Requires an OPEN jornada. Fully settles selected DEBT sales and records collection time, jornada and employee from the session. Payment dialogs always supply the confirmed total in cents; a changed total returns `SALES_CHANGED`. Returns `ActionResult` (errors: `UNAUTHORIZED`, `FORBIDDEN`, `INVALID_INPUT`, `NO_OPEN_JORNADA`, `NO_DEBT_SALES`, `SALES_CHANGED`, `INTERNAL ERROR`) |

Both actions reject duplicate IDs and partially eligible selections with
`INVALID_INPUT`. `toDebt` accepts anonymous sales or sales assigned to the
requested customer. `payAccount` requires every selected sale and its DEBT row
to match that customer. A missing debt row or customer mismatch returns
`INVALID_INPUT`. No eligible sales returns `NO_UNPAID_SALES` or `NO_DEBT_SALES`.
Eligible sales, ownership and balance updates are checked in the write
transaction under the active shift lock. See [Debt rules](business-rules.md#4-debts-and-customer-balance).

`payAccount` locks selected sales and debt rows until the collection commits and
compares the supplied confirmed total with their current amounts before writing.
Open payment dialogs apply current debt snapshots directly from SSE, clear the
received cash and dismiss transfer confirmation when selected accounts change.
Server validation also rejects stale totals when an SSE update has not arrived.

`GET /api/debts/:customerId` supplies authenticated, uncached initial/recovery
reads for open payment dialogs, with deployment and live terminal/session checks.

## Customers: [customers.ts](../lib/actions/customers.ts)

| Function                             | Authorization      | Input and result                                                                                                                                                                                                 |
| ------------------------------------ | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getAllCustomers()`                  | Session            | Customers by name descending. Staff roles receive id, customerName, alias, lastConsumption and registeredDate; the owner receives complete records. `[]` without a session or after a caught failure             |
| `getCustomerPage(query)`             | `customers.manage` | Paginates customer results with search by name or alias and ordering by registration or Spanish name. Returns the common paginated action result with `items`, record `total`, page metadata and explicit errors |
| `searchCustomers(query, limit = 20)` | Session            | Search by name or alias that ignores letter case. Clamps limit (1..100). Alphabetic id/name/alias results. `[]` without a session or after a caught failure                                                      |
| `saveCustomer(data)`                 | `customers.manage` | Validates optional id, name, optional alias (trimmed, max 30 chars) and phone. Creates registration/balance defaults for new customers. Returns `ActionResult`                                                   |

## Users: [users.ts](../lib/actions/users.ts)

| Function                         | Authorization | Input and result                                                                                                                                                                             |
| -------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GetAllUsers()`                  | Owner         | Alphabetic user fields with credential-presence flags, never hashes. Includes role and active status                                                                                         |
| `getStaffPage(query)`            | Owner         | Paginates user directory results with search. Includes credential-presence flags. Returns the common paginated action result with `items`, record `total`, page metadata and explicit errors |
| `searchUsers(query, limit = 20)` | Owner         | Name/username search. Clamps limit (1..100). Alphabetic id/name/username/registeredAt results. Returns `[]` without owner authorization                                                      |
| `createStaff(input)`             | Owner         | Creates a Supervisor or Service account, generates a unique username and six-digit PIN, and returns the PIN once in the action result                                                        |
| `regenerateStaffPin(userId)`     | Owner         | Generates and returns a replacement six-digit PIN once; invalidates existing sessions                                                                                                        |
| `saveUser(data)`                 | Owner         | Updates an existing staff name, role or active status. Owner invariants are enforced; role and active changes invalidate sessions                                                            |

## Inventory: [inventory.ts](../lib/actions/inventory.ts)

| Function                      | Authorization      | Input and result                                                                                                                                                                              |
| ----------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `saveSupply(data)`            | `inventory.manage` | Parses strict integer fields, validates SupplySchema, creates new supplies or atomically updates active supplies by ID, and revalidates inventory and menu. Returns success/error/fieldErrors |
| `getSuppliesData()`           | Session            | Active supplies alphabetically. Staff roles receive id, name, measureUnit, currentStock and active; the owner receives complete records. `[]` without a session or after a caught failure     |
| `getSupplyPage(options)`      | `inventory.manage` | Common paginated action result. `filters.status` accepts `active` (default), `inactive` or `all`; search, status and stock filters precede counting/paging                                    |
| `setSupplyActive(id, active)` | `inventory.manage` | Validates an integer ID and boolean state. Preserves stock, recipes and consumption history. Revalidates inventory, menu and POS. Inactive ingredients block new recipes and sales            |
| `deleteSupply(id)`            | `inventory.manage` | Validates the integer ID and sets active to false. Returns success/error                                                                                                                      |

## Products: [products.ts](../lib/actions/products.ts)

| Function                       | Authorization    | Input and result                                                                                                                                                                                                                                      |
| ------------------------------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `saveProduct(data)`            | `catalog.manage` | Saves validated values. Requires price > recipe base cost. Preserves omitted recipes and replaces supplied ones. Revalidates `/pos`, `/admin/inventory` and `/admin/menu`. Returns success/error/fieldErrors                                          |
| `deleteProduct(id)`            | `catalog.manage` | Validates the integer ID and physically deletes the product. Relations may block deletion. Revalidates `/pos`, `/admin/inventory` and `/admin/menu`. Returns `ActionResult`                                                                           |
| `setProductActive(id, active)` | `catalog.manage` | Validates an integer ID and boolean state. Preserves recipes and sales history. Revalidates menu and POS                                                                                                                                              |
| `getProductsData()`            | Session          | Alphabetic active products with recipes/supplies, excluding products with inactive ingredients. Staff roles receive limited supply fields; the owner receives complete supply records. Returns `[]` without a session or after a caught query failure |
| `getProductPage(query)`        | `catalog.manage` | Paginates menu products with name search, supported sort fields and `filters.status`: `active` (default), `inactive` or `all`. Returns the common paginated action result with `items`, record `total`, page metadata and explicit errors             |

## Expenses: [expenses.ts](../lib/actions/expenses.ts)

| Function               | Authorization                              | Input and result                                                                                                                                                                                                                                                                                            |
| ---------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `saveExpense(data)`    | `expenses.create` + OPEN jornada | Positive integer-cent amount, required trimmed category (1–50 characters), trimmed nonempty description, Date and explicit payment_method (CASH/TRANSFER). No method default. Validates a BillSchema subset, normalizes date to the business calendar date (America/Mexico_City), and derives registered_by from the session. Returns success/error/fieldErrors with sanitized errors |
| `getExpenses(options)` | `expenses.create` or `reports.operational` | Common paginated result, newest dates/IDs first. Personnel without report permission see only their own expenses, total and latest category; report readers see all expenses                                                                                                                                |

## Payroll: [payrolls.ts](../lib/actions/payrolls.ts)

| Function                       | Authorization        | Input and result                                                                                                                                                                                                    |
| ------------------------------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `saveSalaryPayment(data)`      | Owner + OPEN jornada | Validates positive user ID, positive amount, period (reason max 50 code points, total max 65 with prefix) and required payment method. Stores today's payDate and active jornada. Returns success/error/fieldErrors |
| `getSalaryHistory(options)`    | Owner                | Common paginated action result; required `filters.userId`, newest payment dates/IDs first. Explicit validation/authorization/query errors                                                                           |
| `getPayrollUsersPage(options)` | Owner                | Minimal employee picker DTOs using the common paginated result                                                                                                                                                      |
| `getUserPayrollInfo(userID)`   | Owner                | User id/name/username/registeredAt, or null for an invalid ID, absent user/session or caught failure                                                                                                                |

Salary registration requires an open jornada. It creates a salary row, not a
separate expense row.

## Jornada: [jornada.ts](../lib/actions/jornada.ts)

| Function                                                           | Authorization                                 | Input and result                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------ | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hasOpenJornada()`                                                 | Session                                       | Returns a boolean cached for the request. False without a session                                                                                                                                                                                                                   |
| `getOpenJornadaId()`                                               | Session                                       | Returns the active jornada ID or null, sharing the request cache with `hasOpenJornada`                                                                                                                                                                                              |
| `openJornada(input: CashCountInput)`                               | `jornada.open`                                | Validates UUID idempotency key and complete denomination breakdown, derives integer-cent opening amount, then atomically opens the jornada and saves its OPENING count/cash snapshot. A zero total needs `confirmEmpty: true`. Returns the saved `CashCountView`                    |
| `recordCashCount(jornadaId, input)`                                | `jornada.reconcile`                           | Saves an immutable INTERIM count and server cash snapshot at the transaction cutoff. `recountOfId` links an earlier count in the same jornada and requires a reason in `note`. Duplicate request IDs only replay an identical payload by the same operator. Returns `CashCountView` |
| `getCashHandoverContext(jornadaId)` | `jornada.reconcile` | Returns current custodian and whether the caller may deliver. Only the custodian receives the active STAFF/SUPERVISOR recipient list; credential material is omitted. |
| `recordCashHandover(jornadaId, input, incomingOperatorId, pin)` | `jornada.reconcile` and current custody | Verifies a distinct active incoming operator and six-digit PIN with persistent account lockout, then stores an immutable HANDOVER receipt with frozen participant names. Attributes the difference to the outgoing operator and carries accepted cash forward. Uses the shared jornada lock and UUID idempotency; does not change sessions. Rejects recount references. |
| `closeJornada(jornadaId, input: CashCountInput)`                   | `jornada.close`                               | Saves an immutable CLOSING count and closes in one transaction. Requires an OPEN jornada and no UNPAID sales; `OPEN_ACCOUNTS` includes `data: { openAccounts }`. Returns the saved count and revalidates the shift routes                                                           |
| `getCashCountHistory(options)` / `exportCashCountHistory(filters)` | Session; own records or `jornada.viewCash`    | Paginated/filterable count history and a server CSV export. Staff results are scoped to their own counts as outgoing or incoming participant; privileged users may filter by jornada, operator and type                                                                                                                 |
| `getJornadaCollectionsByEmployee(jornadaId)`                       | `jornada.viewCash`                            | Collections attributed to the authenticated collector and receiving jornada, grouped by employee and payment method                                                                                                                                                                 |
| `getJornadaClosingSummary(jornadaId)`                              | Session; own count data or `jornada.viewCash` | Returns saved counts and authorized jornada closing/collection summary. Historical jornadas without count rows remain without synthetic records                                                                                                                                     |
| `getActiveJornadaWithStats()`                                      | Current jornada capability                    | Returns a result cached for the request. Cash summary fields are limited by current authorization. NO_JORNADA includes currentUserId. OWN_OPEN/OTHER_OPEN include jornada status and authorized cash stats                                                                          |
| `getJornadaEmployeeBreakdown(jornadaId)`                           | `jornada.viewCash`                            | Paid record counts/totals by placing user, descending totalSold. Returns an empty list without authorization                                                                                                                                                                        |

`CashCountInput` is defined in [`cash-count.ts`](../lib/cash-count.ts):

```ts
type CashCountInput = {
  requestId: string; // UUID retry key
  denominations: { kind: "BILL" | "COIN"; valueCents: number; quantity: number }[];
  note?: string;
  recountOfId?: number;
  confirmEmpty?: boolean;
};
```

`parseCashCountInput` rejects unknown fields, unsupported/duplicate denominations,
negative or fractional quantities and unsafe totals. Total may not exceed
100,000,000,000,000 cents; zero requires `confirmEmpty: true`. Notes are trimmed
and limited to 1,000 characters. Recount IDs must be positive PostgreSQL Int IDs.
The MXN catalog supports bills of 20/50/100/200/500/1000 pesos and coins of
0.50/1/2/5/10/20 pesos; the minimum count denomination is 50 cents. Bill and
coin entries of the same value are distinct. Zero-quantity denominations may be
omitted; a 5/10/20-cent coin row is invalid even when its quantity is zero.
A new INTERIM may reference a prior OPENING, INTERIM or HANDOVER in the same
open shift, with a required note. Recounting a HANDOVER does not change custody
or replace its accepted baseline. Opening and closing reject recount references.

Saving computes and freezes expected cash, difference and configured tolerance
on the server under the cash-movement lock. Outside tolerance, `note` is required
before any record is saved or discrepancy amounts are returned. `CashCountView`
contains serialized receipt fields; expected, difference, result and summary
fields are omitted without `jornada.viewCash`. Non-owner snapshots mask payroll
and savings components (`savingsOut` and `savingsIn`).

History accepts flat `{ page?, pageSize?, jornadaId?, operatorId?, type? }`
options, defaults to page 1/size 20, caps size at 50 and clamps pages using
canonical pagination metadata in a RepeatableRead snapshot. CSV accepts the
matching filters (including HANDOVER), exports both handover participants and all authorized records and neutralizes spreadsheet
formulas. Own-record scoping also applies to direct action calls and exports.

## Savings: [savings.ts](../lib/actions/savings.ts)

| Function | Authorization | Input and result |
| --- | --- | --- |
| `getSavingsOverview()` | Owner | Returns total, reserved, available, deposited/withdrawn balances, open jornada ID and expected drawer cash in `ActionResult` |
| `getPoolBalance()` | Owner | Returns total balance, deposited and withdrawn amounts, or zeros without owner authorization |
| `getRecentMovements(options)` | Owner | Paginates pool movements and goal allocations/releases with decoded origin, destination and notes; omits operator names |
| `performSavingsOperation(input)` | Owner | Accepts UUID `requestId`, type (`deposit`, `assign`, `spend`, `return`), nullable `goalId`, positive safe-integer cents and trimmed note up to 200 characters (required for `spend`; rejects NUL and isolated UTF-16 surrogates). Validates source balance atomically and ensures UUID idempotency |
| `saveMovement(amount, type, description?, requestId?)` | `savings.deposit` for DEPOSIT; owner for WITHDRAW | Deposits drawer cash into available savings, or spends available savings and creates a bill. Accepts an optional retry `requestId`. Deposits require an OPEN jornada; spending does not |
| `getGoalsWithProgress(options)` | Owner | Paginates goal targets, reserved balances, spent amounts, `fundingStatus` and capped progress. `filters.status` accepts `ACTIVE` (default), `open` (`ACTIVE`/`COMPLETED`), `inactive` or `all`. Optional positive int4 `filters.goalId` fetches a selected goal outside the visible page |
| `saveGoal(data)` | Owner | Accepts optional `id`, name, positive target, description and deadline (`Date`, trimmed `YYYY-MM-DD`, or strict UTC ISO string in years 1900–9999); updates serialize under the savings pool lock |
| `cancelGoal(id)` | Owner | Sets an ACTIVE goal to `CANCELLED` and releases its remaining balance to available savings while keeping history |
| `addContribution(goalId, amount, note?, requestId?)` | Owner | Allocates available savings to a goal; rejects unfunded allocations. Pass the same `requestId` to retry without duplicating the movement |


## Settings: [settings.ts](../lib/actions/settings.ts) & Printing: [printing.ts](../lib/actions/printing.ts)

| Function                        | Authorization | Input and result                                                                                                                                  |
| ------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getSettings()`                 | Session       | Every authenticated role can read CLABE. ADMIN receives full business settings; other roles receive defaults for the remaining fields. Empty/default values without a session or after a caught failure |
| `getPosReceiptConfig()`         | Session       | Returns public customer receipt metadata, PNG logo data URL, and `networkPrinterConfigured` boolean for POS terminals without exposing LAN host/port, CLABE, tolerance, or ESC/POS raster bytes |
| `saveSettings(data)`            | Owner         | Accepts partial CLABE, nonnegative safe-integer `cashCountToleranceCents` up to 100,000,000,000,000 cents, receipt metadata, `receiptShowLogo`, PNG logo (up to 384×192 px and 64 KB) and monochrome raster, and LAN IPv4 printer settings; preserves omitted settings and returns success/error/fieldErrors |
| `printPosReceiptNetworkAction(input)` | `sales.create` | Reconstructs `PRE_CHECK` (`UNPAID` in open jornada) or `RECEIPT` (`PAID`) items/totals authoritatively from PostgreSQL, encodes ESC/POS with an optional logo raster and an at-most-once cash-drawer pulse for configured cash receipts, and sends over TCP/9100 to the saved private LAN IPv4 printer |
| `testNetworkPrinterAction()`    | Owner         | Sends a sample ESC/POS test receipt (including logo raster, without cash-drawer kick) to the saved LAN printer                                    |

Network printing rebuilds items and totals from PostgreSQL. Selected sales must
share an account and, for paid receipts, the same `receiptCollectionId`, payment
method, collector, payment time and receiving shift. The collection UUID is
assigned atomically when payment is recorded and returned by `closeAccountAction`.
Receipt folios use the full `R-<receiptCollectionId>` across reprints. Pre-receipts
show an account reference and no folio. Legacy payments without a collection UUID
can be printed individually with an account reference and no drawer pulse.

`openCashDrawer` defaults to `false`. Printing from the paid-receipt dialog requests
a pulse for cash payments when the printer setting allows it. After validating the
encoded payload, the action atomically claims every sale in that collection before
writing to TCP. Concurrent requests and partial reprints cannot claim it again.
Retries preserve the original drawer intent. An uncertain network failure consumes
the claim, so retrying can print a copy but cannot repeat the pulse. A print failure
does not undo payment.

Receipt logos require complete PNG chunks, valid CRCs and decodable pixels.
The settings action decodes the PNG with Sharp and derives the printer raster from
those pixels. Raster updates, including `null`, require the PNG field. Setting
`receiptLogoDataUrl: ""` clears both outputs. `receiptShowLogo: false` hides both
outputs while retaining the image and raster; the business name stays visible.

Browser preview and print use the same template and styles at 58 or 80 mm.
Printed pages are 297 mm long; longer receipts paginate. ESC/POS uses the printer's
text font and a monochrome raster logo. Partial settings updates read, validate
and write under one transaction-scoped lock, so concurrent host/enabled changes
cannot leave an enabled printer without a valid host.

## Analytics: [analytics.ts](../lib/actions/analytics.ts)

Every query and export checks `reports.operational` and validates its filter at runtime. Delegated reports exclude payroll and private savings movements; the owner retains payroll reports.

| Function                 | Input and result                                                                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getStatistics(input)`   | from/to. Returns `AnalyticsResult<StatisticsData>`                                                                                                                            |
| `getReport(options)`     | Common paginated POST action result with `filters: { from, to, type }`, optional page/pageSize, period-wide summary, columns and notices. Groups are formed before pagination |
| `getReportExport(input)` | Validated from/to/type. Returns `AnalyticsResult<ReportData>` with every matching row and totals, without pagination fields                                                   |

Salary statistics are owner-only; other authorized report readers receive empty
salary groups and zero salary totals. The salaries report and its export require the owner.

Statistics and exports use `AnalyticsResult<T>`: `{ success: true, data: T }` or
`{ success: false, error, message }`. Error codes are PERMISSION_DENIED,
INVALID_FILTER and QUERY_FAILED. Paginated `getReport` uses the shared list
result and its UNAUTHENTICATED/FORBIDDEN/INVALID_INPUT/QUERY_FAILED errors.

Dates must be valid, ordered ISO calendar dates within the 366-day range limit.
Paginated reports use shared page normalization: page 1 and size 10 by default,
with a maximum size of 50. Digit strings are accepted; malformed or nonpositive
page values fall back to 1. Exports accept from/to/type and return all matching
rows without page metadata. [Reporting rules](business-rules.md#10-statistics-and-reports-beta)
define the metrics.

## Shared schemas: [schemas.ts](../lib/actions/schemas.ts)

| Export                                     | Purpose                                                                                                                                                  |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SaleStatusSchema` / `PaymentMethodSchema` | Accepted status/payment values. The payment schema has no default                                                                                        |
| `BillSchema`                               | Positive expense amount, Date, attribution and required payment method                                                                                   |
| `CustomerSchema`                           | Customer fields and optional related data. Writes select id/name/alias/phone                                                                             |
| `DebtorListItemSchema`                     | Minimal debtor list fields, nullable customer names/aliases/dates and numeric amount                                                                     |
| `DebtorsSchema`                            | Debt creation time/jornada and nullable collection time/jornada/employee                                                                                 |
| `ProductSchema` / `RecipesSchema`          | Name (3-40 characters), positive price, positive supply IDs and nonnegative recipe quantities                                                            |
| `SalarySchema`                             | Positive payment, user/date, nonempty period with at most 50 Unicode code points for the reason (up to 65 including prefix), and required payment method |
| `SaleItemsSchema` / `SalesSchema`          | Item/sale fields. Sale payment_method is nullable                                                                                                        |
| `SupplySchema`                             | Nonnegative stock and recipe quantities, nonempty name/unit and positive unit cost                                                                       |
| `UserSchema`                               | Name (3-50 chars with surname), role (`ADMIN`, `SUPERVISOR`, `STAFF`), owner email/password, six-digit staff PIN and active status                       |
| `AnalyticsFilterSchema`                    | Valid ordered calendar dates within a maximum span of 366 days                                                                                           |
| `ReportTypeSchema`                         | sales/products/expenses/salaries/customers/debts                                                                                                         |
| `ReportFilterSchema`                       | Ordered from/to dates plus a supported report type; used for complete exports                                                                            |
| `AnalyticsReportSchema`                    | Common pagination schema with typed from/to/type filters; page 1, size 10, maximum 50                                                                    |

The module exports inferred Bill, Customer, Debtors, Product, Recipes, Salary,
SaleItems, Sales, Supply and User types. Sales and debt actions also export their
own Sale/Debtor result types.

### Input validation

Sales/debt mutations validate selected IDs, item quantities, source, status and
payment method with the shared schemas. `createSale` rejects CANCELLED status.
`updateSaleQuantity` requires a positive integer quantity. The POS decrement from one
uses `cancelSaleAction` to cancel the entire sale.

Save actions validate their own schema subsets. Product and customer writes use
parsed values. User writes also validate email and active field types.
Expense and salary writes require an explicit payment method. By contrast,
`createSale` and `closeAccountAction` default an omitted method to CASH before
validation.

`getDebtorHistory`, product/supply deletion and salary queries validate their
IDs. Jornada and savings use local guards instead of shared input schemas.
Pagination, search and list filters are validated with `createPaginationSchema`.
Session or jornada queries may run before input validation. Validation is not an ownership
or concurrency guarantee.

## Supporting helpers

### Pagination: [lib/pagination](../lib/pagination/index.ts)

| Export                                                                  | Purpose                                                               |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `PaginationOptions`, `PaginatedResult`, `PageResult`, `PaginationError` | Shared inputs, metadata, action result and error types                |
| `createPaginationSchema(config)`                                        | Normalize page/size and validate search, filters and allowed ordering |
| `getPaginationMeta(total, options)`                                     | Validate the count, clamp the page and calculate totalPages/hasMore   |
| `getPaginationOffset({ page, pageSize })`                               | Calculate a nonnegative safe-integer offset                           |
| `emptyPage(pageSize?)`                                                  | Create canonical empty result metadata                                |
| `escapeListSearch(search)`                                              | Escape backslash, percent and underscore in literal list searches     |

Defaults are page 1 and size 10. `PAGE_SIZE_OPTIONS` is 10/20/50; `MAX_PAGE_SIZE`
is 50. Client state, loading and controls live in `components/pagination`.
See [Pagination](pagination.md) for browser history and refresh behavior.

### Account sources: [pos-source.ts](../lib/pos-source.ts)

| Function                                                                                     | Purpose                                       |
| -------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `freeTicketSource(ticketNumber)` / `tableSource(tableNumber)` / `customerSource(customerId)` | Build VL-/MESA_/CL- identifiers               |
| `freeTicketNumber(source)`                                                                   | Read a positive ticket number, or return null |
| `isFreeTicket(source)` / `isAccountSource(source)`                                           | Classify ticket/account sources               |
| `formatSourceType(source)`                                                                   | Spanish label. Unknown values are preserved   |
| `nextFreeTicketNumber(openTicketNumbers)`                                                    | Find the lowest unused positive number        |

Constants are FREE_SALE_SOURCE, FREE_TICKET_PREFIX, TABLE_PREFIX and
CUSTOMER_PREFIX. These helpers do not reserve database identifiers.

### Cash cut: [jornada-cash.ts](../lib/jornada-cash.ts)

`getJornadaCashSummary(jornadaId, openingAmount)` returns the summary for one
jornada. The result contains:

- Sales, debt collections, expenses and salaries grouped by payment method.
- Savings deposits from the drawer (`savingsOut`) and returns to this drawer
  (`savingsIn`). Savings-funded expenses carry no `jornadaId` and do not deduct
  drawer cash.
- Expected cash and transfers, including accepted handover differences in cash
  (`handoverAdjustment`).
- Debt created in the jornada.
- Total pending debt.

All count mutations and `getActiveJornadaWithStats` use it.
`paidSalesForJornadaWhere(jornadaId)` provides the shared direct-payment
receiving-shift filter, using the original jornada only when `paidJornadaId` is
null. Callers separately require PAID status and exclude debt-linked sales.
Cash balance bounds use the same receiving-shift filter.
It is not a Server
Action and has no session check. Callers must authorize access.
[Cash rules](business-rules.md#5-jornadas-and-cash) define the formula.

### Analytics: [analytics.ts](../lib/analytics.ts)

| Function                                                    | Purpose                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `businessDate(date?)` / `businessHour(date)`                | Calendar date/hour in BUSINESS_TIME_ZONE                                        |
| `shiftCalendarDate(value, days)` / `calendarDays(from, to)` | Shift calendar dates and calculate day differences                              |
| `isCalendarDate(value)`                                     | Validate YYYY-MM-DD by round trip check                                         |
| `defaultAnalyticsFilter(days = 30, now?)`                   | Build an inclusive recent range                                                 |
| `analyticsPeriod(filter, now?)`                             | Current/preceding periods and includesToday                                     |
| `businessMidnight(value)`                                   | Resolve calendar midnight in the business zone                                  |
| `timestampRange(filter)` / `calendarRange(filter)`          | Build timestamp/calendar date bounds                                            |
| `compareAmounts(current, previous)`                         | Integer-cent difference and percentage comparison                               |
| `saleOrigin(source)` / `paymentMethodLabel(method)`         | Group origin/payment labels                                                     |
| `specified(value)`                                          | Return "Sin especificar" for missing/blank text                                 |
| `money(value)`                                              | Format MXN                                                                      |
| `calendarDateLabel(value)` / `businessDateTimeLabel(value)` | Format dates and business timezone timestamps                                   |
| `toBusinessCalendarDate(date?)`                             | Normalize Date instant to UTC midnight of business calendar date for `@db.Date` |
| `formatReportCell(value, kind)`                             | Format text, money, integer, date, datetime or percent                          |
| `reportCsv(report)`                                         | Escape CSV, neutralize formulas and add BOM/totals                              |

Constants include BUSINESS_TIME_ZONE (America/Mexico_City) and REPORT_NAMES.
Page-size defaults and limits live in `lib/pagination`. Exported types describe filters, periods, results,
comparisons, metrics, statistics and report data.

### Authentication and browser state

| Source                                                                    | Exports and responsibility                                                                                                                                                           |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`lib/auth.ts`](../lib/auth.ts)                                           | Auth.js auth/handlers/signIn/signOut and the authorizeCredentials re-export                                                                                                          |
| [`lib/auth-credentials.ts`](../lib/auth-credentials.ts)                   | credentialsSchema, authorizeCredentials and isAccountLockedOut; role-aligned bcrypt verification                                                                                     |
| [`lib/auth-lockout.ts`](../lib/auth-lockout.ts)                           | Persistent account attempts and keyed rate limits; legacy process-local counters and testing-only reset helpers                                                                                        |
| [`lib/auth-types.ts`](../lib/auth-types.ts)                               | User roles and session authentication mode; unknown roles are rejected                                                                                                               |
| [`lib/permissions.ts`](../lib/permissions.ts)                             | Route rules, capability catalog, role defaults and configuration helpers                                                                                                             |
| [`lib/action-tracker.ts`](../lib/action-tracker.ts)                       | trackAction counts pending actions; hasPendingActions reads the count; subscribeActionsIdle drains deferred realtime refreshes                                                          |
| [`lib/realtime/`](../lib/realtime/)                                      | Post-commit topic broker, serialized debt snapshots, permission filtering and SSE hooks (`useTopicRevision`, `useRealtimeTopics`, `useDebtAccountsSnapshot`); see the [SSE guide](realtime.md) |
| [`lib/device-settings.ts`](../lib/device-settings.ts)                     | useDeviceSettings (`deviceName`, `receiptPrintMode`, `receiptPaperWidth`), setters, `markHydrated`, and `useDeviceSettingsHydration`               |
| [`lib/printing/`](../lib/printing/index.ts)                               | Receipt builder, PNG/monochrome logo validator & Floyd-Steinberg rasterizer, anti-SSRF LAN IPv4 checks, ESC/POS encoder, TCP/9100 transport, and `setting` helper     |
| [`lib/store.ts`](../lib/store.ts)                                         | useStore count/userName/subMenu and their setters/reset, persisted in app-storage                                                                                                    |
| [`lib/utils.ts`](../lib/utils.ts)                                         | cn combines conditional classes and resolves Tailwind conflicts                                                                                                                      |
| [`lib/monetary.ts`](../lib/monetary.ts)                                   | `roundHalfEven`, `recipeCostCents` and `allocateCents` for exact `BigInt` cent/milliunit arithmetic                                                                                  |
| [`lib/scaled-values.ts`](../lib/scaled-values.ts)                         | `toSafeInteger`, `parseCents`, `parseMilliunits`, `formatCents`, `formatCurrencyCents` and `formatMilliunits` for safe integer boundary conversion and currency/quantity formatting  |
| [`lib/savings-ledger.ts`](../lib/savings-ledger.ts)                       | `savingsOperationSchema`, `encodeSavingsReceipt`, `decodeSavingsReceipt`, `sameSavingsOperation`, `goalSavingsTotals` and `savingsCashDelta` for validated savings receipts and totals |
| [`lib/savings-accounting.ts`](../lib/savings-accounting.ts)               | `readSavingsBalance`, `readSavingsCashFlow` and `readNetSavingsCashOut` for pool, reserved/available and jornada savings cash-flow queries                                           |
| [`lib/client-request-id.ts`](../lib/client-request-id.ts)                 | `createRequestId` generates UUID v4 retry keys using `crypto.randomUUID` or `crypto.getRandomValues` fallback on HTTP LAN origins                                                    |
| [`optimistic-sale.ts`](<../app/(dashboard)/pos/optimistic-sale.ts>)       | makeOptimisticSale, isOptimisticSale and salesOptimisticReducer manage local sale overlays                                                                                           |
| [`use-pos-sale-queue.ts`](<../app/(dashboard)/pos/use-pos-sale-queue.ts>) | usePosSaleQueue queues sequential POS product taps, tracks pending optimistic sales until server confirmation, and enforces a 1-second per-product cooldown after 3 consecutive taps |

Route components and shared UI components are presentation entry points, not
additional domain APIs.

`getRecipeSupplyPage(query)` in `inventory.ts` authorizes `catalog.manage` and
returns the bounded supply data needed by the recipe picker. It does not grant
stock editing. `getSupplyPage` and supply writes retain `inventory.manage`.


## Testing action contracts

Functional action suites live in `tests/integration/`; adversarial race and
regression suites live in `tests/adversarial/`. Generated suites under
`tests/property/` and `tests/fuzz/` exercise the real actions and PostgreSQL while
mocking only request authentication and cache revalidation. Fuzz adapters send
untrusted runtime types across TypeScript signatures, verify the action's exact
error contract and compare persisted domain snapshots around rejected writes.

Property checks use independent integer accounting for cash closures, customer
balances, collections and recipe quantities. PostgreSQL locks order competing
operations; E2E cases retain real requests across permission and state changes.
See [Testing](testing.md) for selection, seed/path replay and blocking regressions,
including confirmed debt totals, live history and role-based CLABE access.
