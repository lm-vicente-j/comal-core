# Pagination

`lib/pagination` is the server-safe source of truth for list inputs, validation,
limits and metadata. `components/pagination` contains the shared client state,
request hook and responsive `DataPagination` control.

## Input and response

```ts
type PaginationOptions<Filters> = {
  page?: number;
  pageSize?: number;
  search?: string;
  filters?: Filters;
  sort?: string;
  order?: "asc" | "desc";
};

type PaginatedResult<Item> = {
  items: Item[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasMore: boolean;
};
```

Paginated actions return `ActionResult<PaginatedResult<Item>, PaginationError>`.
Domain metadata extends that payload: expenses have
`summary: { totalAmount, latestCategory }`; reports have `summary`, columns,
period, type, notices and generation time. `total` always means the number of
matching records or groups. Money remains a safe integer in cents; it never
occupies a pagination count field.

Use `createPaginationSchema` with a typed filters schema and an explicit list
of allowed sort fields. Unsupported nonempty searches or ordering must be
rejected instead of silently ignored. The default page is 1 and default size
is 10; the maximum size is 50, with UI choices 10, 20 and 50. A malformed or
nonpositive page becomes 1; a malformed or nonpositive size becomes 10; a size
above 50 becomes 50. Search is trimmed and limited to 100 characters. Invalid
search, domain filters or sort values return `INVALID_INPUT`.

Empty results have `page=1`, `total=0`, `totalPages=0` and `hasMore=false`.
Out-of-range pages clamp to the last existing page. Use `getPaginationMeta`
and `getPaginationOffset`, rather than repeating those calculations.

Authenticate and authorize every Server Action. Failures use
`UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_INPUT` or `QUERY_FAILED`; they never
become a successful empty page. Read the count, clamped page and related
aggregates in a `RepeatableRead` transaction. Apply the same search and filters
to rows and counts, and sort before applying `take`/`skip` or SQL
`LIMIT`/`OFFSET`. Always include a unique ID as a final ordering key. Preserve
the Spanish customer-name collation and null placement where applicable.
Deterministic ordering does not freeze a dataset between separate requests;
an intervening write can move rows, and refreshing reclamps the active page.

## POST transport and navigation

Paginated list reads use Next.js Server Actions invoked by the client: parameters
travel in the POST body. Routes remain clean, such as `/debtors`,
`/admin/crm`, `/admin/savings`, `/admin/roster` and `/admin/reports`.
There are no pagination GET endpoints or query-string parsers. For example:

```ts
getSalaryHistory({ page: 2, pageSize: 10, filters: { userId: 17 } });
getReport({
  page: 2,
  pageSize: 20,
  filters: { type: "sales", from: "2026-11-01", to: "2026-11-24" },
});
```

`usePaginationState` stores route-local state in `history.state` and
`sessionStorage`, supporting reload and browser Back/Forward without encoding
filters in a URL. A copied link opens the destination's initial or locally
saved view; it does not transfer a filtered page to another browser. Contextual
statistics-to-report links use `preparePaginationNavigation` to transfer the
period and report type locally.

Changes to search, filters, sort, size or employee reset page 1. Search replaces
the current history entry and requests debounce for 300 ms. Other explicit
navigation pushes a history entry. CRM lists customers; Access lists personnel.
Savings has Metas and Movimientos tabs; switching tabs clears list criteria and
keeps the page size.

`usePaginatedResource` sends the action request, ignores obsolete responses and
handles page clamping. Pass the list's domain topics in its `topics` option;
`usePaginatedTable` accepts them as its fourth argument. Enabled resources
refresh on matching notifications or a full resync. Disabled pickers do not
query in response to events, and idle lists do not poll.

The hook retains valid rows during background refresh and shows loading or
error states for navigation and failed requests. Mutation success handlers
must call `refresh()` explicitly; `router.refresh()` alone does not invalidate
client-owned list data. Paginated reads and product saves use `trackAction()`
so realtime refreshes wait for pending actions. Product saves include their
success handler and list invalidation in the tracked promise, allowing the
local reload and queued notifications to combine. The explicit reload resolves
the page, then topic-driven refresh continues on that page. See
[Operational synchronization and SSE](realtime.md).

Show `PaginationErrorState` on failure and avoid presenting a loading
or failed query as an empty dataset. `DataPagination` owns desktop and mobile
controls, sizes and accessible pending states. `MobilePagination` stops submit
and keydown propagation on its page-jump form and selector dialog so embedded
pickers do not submit parent forms or trigger command selection. TanStack tables
consume server pagination and do not sort or filter a single returned page as if
it were the full dataset.

Below `lg`, page pagination stays fixed above the bottom navigation in every
module. The page selector dialog contains the record count and page-size
selector. The component reserves its measured height so the last record remains
reachable. Desktop controls stay in the page flow. Mobile controls are hidden
for empty or single-page lists. Embedded employee and recipe-supply pickers use
`placement="inline"` to keep their controls inside the picker.

### Keyboard focus and known limits

Closing the mobile page selector restores keyboard focus to its button, or to
a visible control in the same list or picker when pagination disappears.
The list focus scope excludes sidebar navigation and survives responsive view
changes. Nested picker restoration waits for the enclosing dialog to become
interactive again; route changes and closed pickers cancel restoration.

Pending navigation, desktop page-size changes, clamping to one page and closing
a desktop selector after resizing have browser regressions from
[#71](https://github.com/lm-vicente-j/comal-core/issues/71). Deferred restoration
returns focus to an available control after loading and cancels when the user
interacts outside its scope. The cases and focused command are listed in
[Testing](testing.md#pagination-focus-regressions); that issue identifies their
origin rather than the result of a current run.

## Consumer inventory and exceptions

| Consumer | Pagination and aggregate policy |
| --- | --- |
| Debtors | Server pages of customers whose debt rows and linked sales have DEBT status. Debt aggregation is restricted to page IDs; the global summary is independent of search and page. |
| CRM customers / Access personnel | Independent server pages; customer collation is preserved. Personnel queries require the owner. |
| Menu | Server product pages filtered by activity and POST-paginated active supply picker; existing recipe choices persist across searches. |
| Inventory | Server supply pages filtered by activity (active by default); stock and activity filters apply before counting and pagination. |
| Expenses | Server pages of expense rows. `summary.totalAmount` and latest category ignore search/page but remain restricted to the user's own expenses without operational-report permission. |
| Payroll | Server pages filtered by employee; employee picker uses its own bounded server pages and keeps the selected employee independently. |
| Savings movements | Server pages of movements; pool totals include all movements. |
| Savings goals | Server pages filtered by `ACTIVE`, `open` (the view default), `inactive` or `all`; progress combines the reserved balance and spent amount. The embedded goal picker has its own search/page controls. |
| Cash-count history | Server pages with flat jornada/operator/type filters. Defaults to 20 records, maximum 50; canonical metadata and page clamping. STAFF reads include only counts authored by that operator or handovers received by that operator. |
| Reports | Server pages of records or groups, counted after grouping. Period-wide summaries and notices are calculated before limiting rows. Salary reports and exports are owner-only. |
| Statistics customers | Server pages of customer aggregates; other statistics remain full-period aggregates. |

POS and Jornada Hoy use complete operational snapshots and account calculations.
Jornada Historial paginates immutable cash counts through
`getCashCountHistory({ page, pageSize, jornadaId?, operatorId?, type? })`.
Its compact controls and flat filter validator are separate from the shared
client request hook; metadata and offsets use the common server helpers.

The Jornada page requests 10 rows; the action's standalone default is 20.
History reloads its applied filters and current page after cash, shift or
permission notifications, ignoring superseded responses. Filter drafts stay
unchanged. Count dialogs remain mounted independently of changing history rows.

`exportCashCountHistory(filters)` exports every authorized matching count as
server-generated CSV, independently of the visible page. Their selector actions
remain separate.
Complete debt-account and sale-item reads used to confirm an individual payment
are also operational detail snapshots, rather than independently navigable
record lists. Single-entity detail reads do not paginate. Debt confirmations
receive bounded current-account snapshots through SSE and use authenticated
`GET /api/debts/:customerId` for initial and recovery reads. This detail endpoint
does not change the paginated list transport.

The recipe picker keeps its pagination state local to the editor and reads
active supplies through the shared POST contract. Selected inactive supplies
remain available from the existing recipe details. Charts, bounded rankings
and financial summaries are aggregates, not independently paginated lists.
Statistics computes its full-period charts from a consistent snapshot; the
client table does not receive the full customer list.

Report CSV/print uses `getReportExport({ from, to, type })` with a separate
unpaginated `ReportData` result. It includes every matching row and the full
totals, preserving CSV formula sanitization. Do not simulate an export by
increasing `pageSize` or attaching misleading pagination metadata.

New growing lists must use the shared contract, schema, request hook and UI.
Add any intentional exception to this inventory with its reason.

Pending pagination restores focus after controls become available again. A
page-size selector whose trigger disappears during resizing returns focus to
its list or picker scope. Outside pointer or focus interaction cancels deferred
restoration, including callbacks already queued for the next frame.


## Regression checks

Browser pagination coverage includes fixed controls, last-row reachability,
focus restoration, request failure/retry, page clamping and responsive picker
changes. The selector-state regression filters its own eleven product fixtures,
reduces them to ten, waits for modal exit cleanup, and restores the eleventh row
without reopening the selector.

```bash
npm run test:e2e -- tests/e2e/97-adversarial-mobile-r3.adversarial.spec.ts --project desktop --grep 'MobilePagination closes'
npm run test:e2e -- tests/e2e/98-mobile-pagination-fixed.spec.ts tests/e2e/99-adversarial-5de86fc.adversarial.spec.ts tests/e2e/100-adversarial-focus-round2.adversarial.spec.ts tests/e2e/101-adversarial-focus-round3.adversarial.spec.ts --project desktop
```

See [focus scenarios](testing.md#pagination-focus-regressions) and
[navigation and fixture validation](testing.md#desktop-navigation-and-fixture-validation-2026-12-03)
for Round 2/3 browser coverage and the forced save/refresh race.
