# Modules

The interface uses Spanish labels and English route paths. Access manages
personnel, permissions, and devices; CRM manages customers. Route groups
such as `(dashboard)` are not part of the URL. This page describes screen access. [Action reference](actions.md) documents server permissions.

## Route map

| Screen                                    | Route               | Action source                            | Access                                                  |
| ----------------------------------------- | ------------------- | ---------------------------------------- | ------------------------------------------------------- |
| Login                                     | `/login`            | `auth_action.ts`                         | Guest                                                   |
| Inicio                                    | `/`                 | Welcome page                             | Session                                                 |
| Ventas / POS                              | `/pos`              | `sales.ts`, `customers.ts`, `debts.ts`, `printing.ts`, `settings.ts` | Signed-in roles, by capability                          |
| Deudores                                  | `/debtors`          | `debts.ts`                               | Signed-in roles, by capability                          |
| Egresos                                   | `/expenses`         | `expenses.ts`                            | Signed-in roles, by capability                          |
| Inventario                                | `/admin/inventory`  | `inventory.ts`                           | `inventory.manage`                                      |
| Menú                                      | `/admin/menu`       | `products.ts`, `inventory.ts`            | `catalog.manage`                                        |
| CRM                                       | `/admin/crm`        | `customers.ts`, `users.ts`               | `customers.manage`; staff administration is owner-only  |
| Salarios                                  | `/admin/roster`     | `payrolls.ts`, `users.ts`                | `payrolls.manage` (owner-only)                          |
| Ahorros                                   | `/admin/savings`    | `savings.ts`                             | Deposit capability; withdrawal and goals are owner-only |
| Jornada                                   | `/admin/jornada`    | `jornada.ts`                             | Open, close, reconcile and view-cash capabilities       |
| Ajustes / General                                   | `/admin/settings`   | `settings.ts`, `printing.ts`             | Owner-only business and device configuration            |
| Ajustes / Access (Personal, Permisos, Dispositivos) | `/admin/access`     | `users.ts`, `security.ts`, `terminal.ts` | Owner-only                                              |
| Estadísticas (beta)                       | `/admin/statistics` | `analytics.ts`                           | `reports.operational`                                   |
| Reportes (beta)                           | `/admin/reports`    | `analytics.ts`                           | `reports.operational`                                   |

[Desktop](../components/layout/sidebar.tsx) and
[mobile navigation](../components/layout/mobile-nav.tsx) use the shared route
permissions. In both views, **Ajustes** groups **General** (`/admin/settings`)
and **Access** (`/admin/access`) for the owner. Operators with open/close permissions reach Jornada from the
desktop header pill (to the left of the user menu) or the mobile topbar menu.
Staff with reconcile permission get a direct **Contar caja** pill for an open
shift and a **Historial de caja** pill when no shift is open, without exposing
expected cash. Users with `jornada.viewCash` see the active shift status and
expected cash inside the desktop header pill and open its popover for cash
sales, debt collections, expenses and the **Ver detalles** link; inactive or
other-operator shifts display compact alert pills whose popovers explain the
state and link to shift actions. Below `lg`, all jornada states appear only in
the mobile topbar menu. The mobile user menu shows Jornada status to staff and
includes **Switch operator / sign out** for every role. The switch clears the
previous operator's local session data. Mobile users only see links their
current role can access.

The desktop sidebar selects the module containing the current route from the
first render. Browsing another group does not navigate; reloading returns to
the active page's module. Group browsing uses component state keyed by pathname.
See the
[navigation validation](testing.md#desktop-navigation-and-fixture-validation-2026-12-03)
for coverage, commands and verified results.

Below `lg`, all paginated modules keep their pagination bar fixed above the
bottom navigation while records scroll. The bar is hidden for empty or
single-page lists. Employee and recipe-supply pickers keep pagination inside
their own selector. Lists default to 10 records per page, with choices of 10,
20 or 50. Search, filters, page and tab are stored in browser history and
`sessionStorage`, without query parameters. See [Pagination](pagination.md).

Mobile selector closure and responsive view changes restore focus within the
list or picker. Pending requests, desktop size selectors and outside interaction
have dedicated [focus regressions](testing.md#pagination-focus-regressions).

Optimiza is hidden. Its navigation definitions mention engine, predictions,
accuracy and supply routes under `/admin/analysis/`, but those pages do not
exist.

## Login

Owner, Fixed and Mobile use a stable compact form. Mobile uses the white panel,
rounded font and orange title/submit style. An unauthorized staff sign-in opens
**Autorizar dispositivo** as a dialog; a discreet link also opens it. Pending
requests survive dismissal and owner approval returns to the approved terminal
mode. PIN fields clear after an attempt. Owner login and first-owner setup
remain available without browser authorization.

## Point of sale

[Desktop POS](<../app/(dashboard)/pos/pos-manager.tsx>) and
[mobile POS](<../app/(dashboard)/pos/MobilePosManager.tsx>) share Server Actions.
The operator chooses a table, registered customer (`CL- <customerId>`) or guest
account, searches products and adds items. On mobile, the title, account
controls, search field and bottom navigation stay visible while the product
catalog scrolls, and the bottom charge bar appears above the navigation bar
only when an open account is selected. When no products are registered,
both views display an explicit empty-catalog message; product cards wrap long
names cleanly alongside price badges. Product taps enqueue sequential UNPAID
sales that adjust ingredient stock; optimistic rows appear immediately and stay
visible until their server records arrive. Tapping the same product 3 times in a
row disables only that product button for 1 second while the queue continues
processing. Account switching, checkout, and line editing stay disabled until
pending sales finish and receive real IDs.

An account lists unpaid records from the active shift. **Cerrar cuenta** keeps
its receipt items and total synchronized with live account updates while open
and freezes the selected sales and total when confirming cash or transfer
payment. **A deuda** assigns selected unpaid sales to a customer. Successful
settlement returns to the guest sale view.

Guest tickets reuse the lowest available positive number and reserve it
atomically in PostgreSQL (`pg_advisory_xact_lock`, 15-minute TTL) across
terminals before items are added. A persistent account ID distinguishes open
tickets if their numbers are reused. Paid guest sales move to `VENTA_LIBRE`.

Desktop checkout shows grouped items and an icon button to print the unpaid
account. The pre-receipt states **PRE-RECIBO · CUENTA PENDIENTE DE PAGO** and
**No es comprobante de pago**, with an account reference and no receipt folio.
Payment assigns the complete **R-<receiptCollectionId>** folio. Browser and network
reprints keep that folio, including partial reprints. Older payments without a
collection UUID show an account reference.

The **Impresión de recibo** checkbox starts checked for each checkout. After cash
payment or confirmed transfer, it opens a separate **Recibo** dialog with
**Imprimir / Cerrar** actions. Unchecking it returns directly to the POS. The
receipt scrolls when needed while its actions remain visible. Browser preview and
print share the same template, font, alignment, colors and paper width. Printing
starts only when the operator selects **Imprimir**. Network errors appear in the
dialog with retry and browser-print options; they do not undo payment.

Mobile provides the same receipt flow from its account sheet and requires
sufficient received cash. Desktop product and account-products panels share
their bottom edge. [Payment rules](business-rules.md#3-payment-confirmation)
distinguish UI controls from action checks.

New sales and closure need an OPEN jornada.
The page loads today's sales using the business timezone (`America/Mexico_City`)
plus open `UNPAID` accounts in the active jornada, excluding cancelled records.

## Debtors

Deudores groups pending debt by customer and shows the total amount, active
debtors and today's collections. Operators inspect sale details and fully
settle selected debts in cash or by transfer. Mobile Deudores keeps the summary
cards and search bar fixed while the table scrolls above a pinned mobile
pagination bar.

Cash requires a received amount and sufficient funds.
Transfer requires manual confirmation that the money was received.

The payment dialog loads its debt amounts when opened and subscribes to debt
and shift SSE notifications while open. Changed accounts update the total,
clear received cash and dismiss transfer confirmation so the operator reviews
the current debt. Collection submits the confirmed total for transactional
server validation. A collection elsewhere removes the settled customer from the
live list and dismisses that row's payment dialog.

Collection needs an OPEN jornada. The receipt counts in that jornada's cut.
The interface blocks collection without an open jornada.
It also handles NO_OPEN_JORNADA when the server rejects a request.

The operational list and beta debt report use different filters.
[Debt rules](business-rules.md#4-debts-and-customer-balance) explain them.

## Inventory and menu

Inventario lists active supplies and edits name, stock, unit and cost.
Desktop/mobile views support name search, stock and activity filters, and
kg/g/Lt/piece units. Deactivate or reactivate supplies with confirmation.
Deactivation keeps recipe references and blocks new sales of dependent products.

Menú shows products, current prices, recipe costs and utility per unit, with
server-side search and pagination. Mobile controls stay above the bottom
navigation while the product list scrolls. Sale prices must exceed recipe base cost.
Desktop editing uses the **Editar Producto** panel with an **Editar insumos**
dialog to replace recipes; mobile edits preserve an omitted recipe. Activity
filters show active, inactive or all products. Deactivation and reactivation
preserve recipes and sales history. Inactive ingredients remain visible in
existing recipes and are marked as inactive. Current recipe utility is not
historical profit.

## CRM

Customer creation and editing require the `customers.manage` capability in the
Server Action as well as on the CRM page. CRM manages customers with server-side search and pagination,
fixed mobile controls, silent background refresh and editors. Customers sort by
registration or Spanish name, search by name or alias, display the `Alias`
column/field, and include optional alias (up to 30 characters) and phone
number fields. Owner access controls manage staff identity, active status, role
and one-time six-digit PIN generation. The unique owner cannot be deleted,
deactivated or demoted through staff administration. Staff PINs are not shown
again after creation or regeneration.

The server returns flags indicating whether credentials exist instead of hashes,
and restricts user directory queries to the owner.
Customer and user deletion is not implemented. Customer updates preserve an
omitted alias or phone. See [CRM rules](business-rules.md#7-crm-and-users).

The **Access** screen under **Ajustes** uses the system color palette and groups controls under
**Personal**, **Permisos** and **Dispositivos**. Every change requires a system
confirmation dialog: creating personnel; changing a person's name, role or
status; renewing a PIN; saving role permissions; authorizing, renaming, changing
the type of or revoking a device. Canceling leaves the data unchanged. Compact
actions sit beside their fields, and device revocation uses a red revoke icon.
Permission confirmations list the changed permissions and their target states.
Failed changes keep the dialog open with an error and allow retry or cancellation.

## Expenses and salaries

Egresos displays a paginated history. Users with expense permission but without
operational-report access see only their own recorded expenses and totals.
Authorized reporting roles see the overall expense total and history. The record
count follows the list query; the total amount and latest category cover all
expenses within the user's authorization scope, independently of search and
page. Missing descriptions appear as `*NO DESC`. Calendar dates retain
their date when displayed.
Its dialog records description, amount, category, business calendar date
(`America/Mexico_City`) and an explicitly chosen payment method in the active
jornada, attributed to the authenticated employee.

Salarios searches staff and loads the selected user's payment history.
ADELANTO, BONO and SUELDO use a summary followed by final confirmation.
The user must choose cash or transfer. Payment buttons are disabled without
an OPEN jornada, and server rejection updates the notice.

Salary payments belong to their jornada and reduce expected cash or transfers.
The history and confirmation show the method. There is no salary reversal action
or automatically created expense row.

## Savings and jornada

Ahorros connects available reserves and savings goals to the business cash ledger.
The owner views total savings, reserved goal balances and available money.
Metas displays the available balance and paginated goal cards. Movimientos paginates
origin, destination, amount, purpose and date without exposing operator names.
The goal picker searches and paginates independently inside its popover.

- **Apartar dinero:** moves cash from the open jornada into a goal or available savings.
- **Asignar a meta:** allocates available savings to a goal without changing drawer cash or total savings.
- **Usar ahorro:** records a CASH expense funded by savings and deducts the selected reserve without charging the drawer.
- **Devolver a caja:** deducts the selected reserve and adds cash to the open jornada.
- **Cancelar meta:** confirms cancellation on active goal cards and releases any remaining reserve to available savings.

Allocations, spending and cancellations work even when no jornada is open. The server validates source balances and deduplicates retries by request UUID. Goal cards separate the remaining reserved balance from amounts spent; progress combines both up to 100%, and returned amounts do not count toward progress.

Staff with `savings.deposit` use a deposit-only screen and the Jornada deposit control. They cannot view balances or goals, allocate funds, spend savings or return cash. All savings records persist in PostgreSQL through the savings ledger.

Jornada has Hoy and Historial tabs. Hoy keeps the cash and transfer summaries,
sales totals by placing employee, and collections by receiving employee. A
savings deposit control is available to users with `savings.deposit` and
reduces expected drawer cash. Opening, interim, handover and closing counts use a compact
denomination grid with quantities and subtotals, starting at 50-cent coins.
Expected amounts and differences appear in saved receipts only for users with
`jornada.viewCash`.
Staff may reconcile and see their own receipts without seeing expected cash.
Historial filters immutable counts by jornada, operator and type, provides
server CSV export, and opens the saved shift summary on demand. Recounts create
a new interim record with a required reason and a link to the prior count.

The owner can open or close any jornada. Supervisor may be granted those
capabilities; Service starts without them. Counts are denomination-based and
append-only. The owner sets a cash discrepancy tolerance in business settings.
Closing is blocked while UNPAID accounts remain; DEBT may be collected in a
later jornada. The employee who placed a sale remains its sales attribution;
debt collection is attributed to the authenticated collector and receiving
jornada. OPENING, INTERIM and CLOSING count authors are not automatically
responsible for their differences; HANDOVER differences are attributed to the
outgoing custodian.

**Entregar caja** is available only to the current custodian with
`jornada.reconcile`. The recipient selector lists other active Service and
Supervisor operators with PIN credentials. Six masked digit boxes collect the
selected recipient's PIN; verification confirms receipt without changing the
signed-in session. The owner can open, count and close jornadas but cannot
receive a PIN-based handover. Custody starts with the opener and advances to the
latest confirmed recipient. Accepted cash becomes the next custodian's baseline,
so earlier differences are not charged again. Both participants can read their
own handover receipts and history; only `jornada.viewCash` reveals expected cash
and differences.

The mobile dialog keeps totals and controls reachable while scrolling. Saved
opening and closing receipts stay visible until **Listo** or explicit dismissal,
including when server revalidation or background refresh changes Jornada state.
Revoked cash-view permission hides expected/difference fields after refresh.
Dismissal restores keyboard focus to the launcher or the Jornada panel, and
a capture whose shift closed elsewhere explains that the jornada is closed.
Operators without jornada capabilities see status without editing controls.

History reloads its applied filters and current page after cash, shift or
permission SSE notifications. Draft filters stay unchanged. **Recontar** is
visible only with `jornada.reconcile` for an INTERIM count in the active jornada.
The count dialog stays mounted while live history changes, preserving its saved
receipt until dismissal.

## Settings

**Ajustes** groups **General** (`/admin/settings`) and **Access** (`/admin/access`).
**General** separates shared business settings from browser preferences.
The shared dashboard scroll container bounds absolutely positioned form controls,
keeping content scrolling inside the panel without moving the menu or creating
an outer document scrollbar, including before hydration and during keyboard scrolling.
PostgreSQL stores the CLABE, cash-count tolerance, receipt header/footer, default
paper width, processed logo and optional LAN ESC/POS printer configuration.
Every authenticated role can read CLABE in transfer confirmation; only ADMIN
can edit it. Open transfer dialogs reload CLABE after settings notifications.
**Solo nombre del negocio, sin logotipo** hides the logo in previews and both
print modes while preserving the uploaded image. Uploads accept PNG, JPEG or WebP
up to 2 MB and produce a monochrome PNG/raster up to 384×192 pixels.

The network printer accepts private or loopback IPv4 addresses and a TCP port
(9100 by default). Its test ticket requires owner authorization and never opens
the cash drawer. The app server must be able to reach the printer.

Browser preferences store the device label, print mode and paper-width override.
The browser test uses the selected draft paper width. Printing errors show a
dialog that can be dismissed or retried. A blank CLABE shows a notice without
blocking manual transfer confirmation.
**Access** manages personnel, role permissions, and server-stored terminal names
and types.

## Statistics and reports (beta)

Estadísticas shows paid amounts, units and record counts.
It compares each period with the previous period.
Breakdowns cover times, products, account sources and payment methods, with
fixed mobile pagination on the customer breakdown table.
The screen reports expenses. Salary statistics are owner-only; other authorized
report readers receive empty salary groups and zero salary totals.
It includes activity from identified customers.

Reportes provides sales, products, expenses, salaries, customers and debts.
Date ranges, type and page use the shared local navigation state. Pages default
to 10 records or groups and permit up to 50. CSV export and browser printing
request every matching row and the full period totals. The browser may save
print output as PDF.

Both screens and exports require the `reports.operational` capability.
The salaries report and its export additionally require the owner.
[Reporting rules](business-rules.md#10-statistics-and-reports-beta)
define date handling, filters based on current status and balance limits. Optimiza,
forecasts and historical profit are not implemented.


## Browser validation

Functional and adversarial browser suites live together in `tests/e2e/`;
adversarial filenames end in `*.adversarial.spec.ts`. New POS scenarios cover
cross-jornada debt collection, response loss, independent terminals, revoked
permissions, catalog deactivation and inventory restoration. Their 320×480 and
1280×800 viewports are explicit loops in the desktop project.

Confirmed debt amounts, history refresh, recount permissions and CLABE visibility
have eleven ordinary blocking browser cases. A three-terminal browser test checks
live cash and transfer confirmations on desktop and mobile within two seconds of
the persisted remote write, without reloading. Mobile layout
checks require the POS chip row to fit its short-screen wrapper and compact
operator labels to fit the Jornada user menu. The focused desktop/mobile
coverage includes product saves, navigation and refresh races. See
[Testing](testing.md#desktop-navigation-and-fixture-validation-2026-12-03) for
coverage and verified results. Captures and traces are CI artifacts under
`ci_results/`; they are not committed documentation assets.
