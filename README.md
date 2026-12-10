<h1 align="center">
  <img src="./app/icon.svg" width="40" height="40" alt="" align="absmiddle">
  Comal Core
</h1>

<p align="center">
  <strong>Comal Core is a point-of-sale application for food businesses with one location.</strong><br>
  It manages sales, cash shifts, inventory, debts and daily administration.
</p>

<p align="center">
  The interface is in Spanish and works in desktop and mobile browsers.<br>
  Access manages personnel, permissions, and devices.
</p>

## Features

- **Accounts:** manage tables, registered customers and guests. Guest ticket
  reservations and account IDs keep reused ticket numbers distinct across terminals.

- **Sales and receipts:** adjust quantities or cancel items within role and shift boundaries.
  Settle accounts in cash or by transfer using the selected sales and confirmed total.
  Payments record their collection time, receiving shift and collecting operator.
  Print unpaid pre-receipts and paid receipts from desktop or mobile POS through
  the browser (58/80 mm or PDF) or a LAN ESC/POS printer (`TCP/9100`). Paid receipts
  keep their full `R-<receiptCollectionId>` folio across reprints. Settings control
  the business header, footer and optional monochrome logo.

- **Fiado:** assign unpaid sales to a customer. Record when each debt was
  collected, who received it and the jornada that received the money.

- **Inventory and menu:** manage supplies, units and stock. Define recipes and
  prices, ensuring prices exceed recipe base costs. Disable and reactivate supplies
  and products while preserving recipes and sales history. Disabled supplies also
  block sales of products that use them. Review current recipe costs.

- **Cash shifts:** record immutable opening, interim, handover and closing counts,
  starting at 50-cent coins. Hand over cash to an active Service or Supervisor
  operator who confirms through six masked PIN boxes. Handover differences belong
  to the outgoing operator and accepted cash carries forward. The owner retains
  opening, counting and closing permissions but is not a PIN-based recipient.
  Review cash and transfers separately, filter count history and export CSV.
  Authorized roles see saved expected cash, differences and tolerance results.
  Closing requires resolving every unpaid account; fiado can carry to a later shift.

- **Expenses and salaries:** record expenses, salary payments, advances and
  bonuses with validated reasons and periods. Choose a payment method for each payment.

- **Access:** create the single owner during first installation, configure
  Supervisor and Service permissions, issue one-time staff PINs, and approve,
  rename, change or revoke authorized browsers.

- **Administration:** search and page through customers, staff and menu products.
  Set aside business cash, reserve it for savings goals, record spending from
  savings, and return unused money to the drawer. Configure shared bank details.

- **Live updates:** connected terminals refresh affected views after a change
  is saved. Updates respect each operator's permissions. Dashboard tabs do not
  poll unchanged data and catch up when they reconnect or become visible.
  Public demo mode synchronizes committed database changes with bounded requests
  every three seconds while a dashboard is visible.

- **Reporting:** the owner and roles with operational reporting permission can view statistics and filter them by date.
  Export reports as CSV or print them. These features are in beta.

## Project status

> **Comal Core 1.1.0-demo.0 is the public Amplify demo on the `demo` branch.**
> Follow the [demo deployment guide](docs/demo.md) to configure hosting and try two devices.
> Licensed under Apache 2.0.
> See the [Changelog](CHANGELOG.md) for release history.

The browser must reach a running application server. The server needs PostgreSQL.
Both services can run locally.

Without demo mode, live updates use one long-running Node.js application process. Reverse proxies
must stream `/api/events` without buffering. See
[deployment limits](docs/realtime.md#deployment-and-operational-limits) before
running multiple application processes or serverless instances.

The browser cannot queue sales when the server is unavailable. The project has
no packaged offline installer or integrated backup workflow.

Payment confirmation is manual. Bank reconciliation is not implemented.
Kitchen orders and a kitchen display are not implemented.
Forecasts and historical recipe profit are also outside the implementation.

See [Business rules](docs/business-rules.md) for current behavior and known limits.

The [cash and POS checks](docs/testing.md#cash-lifecycle-and-pos-review-2026-11-26)
enforce confirmed debt amounts, live count history, recount permissions and CLABE
visibility for authenticated roles. Open debt confirmations and count history
follow SSE updates from other terminals. All eleven regression scenarios are
ordinary blocking tests; their failures fail the browser suite and CI.

The mobile Jornada user menu displays up to 12 characters of the shift opener's
name, followed by `...` for longer names. See the
[regression coverage](docs/testing.md#ci-regression-tracking).

## Technology

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16.4.6-111111?style=flat-square&amp;logo=nextdotjs&amp;logoColor=white&amp;labelColor=555555" alt="Next.js 16.4.6" height="22">
  <img src="https://img.shields.io/badge/React-19.3.1-149ECA?style=flat-square&amp;logo=react&amp;logoColor=white&amp;labelColor=555555" alt="React 19.3.1" height="22">
  <img src="https://img.shields.io/badge/TypeScript-6.0.3-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white&amp;labelColor=555555" alt="TypeScript 6.0.3" height="22">
  <img src="https://img.shields.io/badge/Tailwind_CSS-4.3.5-0891B2?style=flat-square&amp;logo=tailwindcss&amp;logoColor=white&amp;labelColor=555555" alt="Tailwind CSS 4.3.5" height="22">
  <img src="https://img.shields.io/badge/Zustand-5.1.0-8D6E63?style=flat-square&amp;labelColor=555555" alt="Zustand 5.1.0" height="22">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Prisma-7.10.1-5A67D8?style=flat-square&amp;logo=prisma&amp;logoColor=white&amp;labelColor=555555" alt="Prisma 7.10.1" height="22">
  <img src="https://img.shields.io/badge/PostgreSQL-16%20%28CI%29-4169E1?style=flat-square&amp;logo=postgresql&amp;logoColor=white&amp;labelColor=555555" alt="PostgreSQL 16 in CI" height="22">
  <img src="https://img.shields.io/badge/Node.js-24.24.0-339933?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white&amp;labelColor=555555" alt="Node.js 24.24.0" height="22">
  <img src="https://img.shields.io/badge/Vitest-5.1.1-6E9F18?style=flat-square&amp;logo=vitest&amp;logoColor=white&amp;labelColor=555555" alt="Vitest 5.1.1" height="22">
  <img src="https://img.shields.io/badge/Playwright-1.65.1-2EAD33?style=flat-square&amp;labelColor=555555" alt="Playwright 1.65.1" height="22">
  <img src="https://img.shields.io/badge/ESLint-9.39.5-4B32C3?style=flat-square&amp;logo=eslint&amp;logoColor=white&amp;labelColor=555555" alt="ESLint 9.39.5" height="22">
</p>

| Area | Technology |
| --- | --- |
| Application framework | Next.js 16 |
| Interface | React 19 |
| Language | TypeScript |
| Business operations | Server Actions |
| Live updates | Authenticated Server-Sent Events (SSE) |
| Authentication | Auth.js 5 |
| Data access | Prisma 7 |
| Database | PostgreSQL |
| Testing | Vitest 5, Playwright and fast-check 4 |

Desktop and mobile views share the same backend.
[Architecture](ARCHITECTURE.md) explains the request flow and data boundaries.

## Requirements

> On the `demo` branch, follow [the Amplify demo guide](docs/demo.md) to deploy and try two devices on one computer.

- Node.js `24.24.0` LTS, pinned in [`.nvmrc`](.nvmrc) for local development and CI.
- npm and a running PostgreSQL instance with ICU collation support.
- A dedicated development database and separate databases for tests.
- Bash and `psql` if you use the optional test database helper.

## Installation

### 1. Clone the repository

```bash
git clone https://github.com/lm-vicente-j/comal-core.git
cd comal-core
```

### 2. Create a database and configure the environment

Create an empty development database. If PostgreSQL's CLI and the `postgres`
role are available:

```bash
createdb -h localhost -p 5432 -U postgres comal_pos
```

Copy the environment template:

```powershell
# PowerShell
Copy-Item .env.example .env
```

```bash
# Bash
cp .env.example .env
```

Set `AUTH_URL=http://localhost:3000` and `AUTH_TRUST_HOST=true` locally, then
open that exact origin. Preview and production also require `AUTH_URL`.
HTTPS requires a proxy that overwrites host/protocol headers with canonical
values. See [Deployment](docs/deploy.md).

Set `DATABASE_URL` and `DIRECT_URL` to your development database in `.env`.
For a local instance, both can use the same URL. Generate three independent secrets for authentication, installation, and PIN lookup:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))" # run three times for separate values
```

Set the generated values as `AUTH_SECRET`, `INSTALLATION_SECRET`, and `PIN_LOOKUP_SECRET` in `.env`. Keep
all three server-side. `INSTALLATION_SECRET` is used only by first-owner setup at `/login`;
it is never sent to the browser. Setup requires the owner's name, email, a
password of at least 12 characters, confirmation and this secret. Creation does
not sign in automatically. An initialized or populated database never reopens
setup. The owner always signs in with email and password from any browser.

See [Getting started](docs/getting-started.md) for connection settings and
environment precedence.

### 3. Install dependencies and apply migrations

```bash
npm ci
npx prisma migrate dev
```

The committed migrations are intended only for fresh installations on an empty
database. See [Schema maintenance](docs/database.md#schema-maintenance).

### 4. Create the owner or optional demo accounts

For a real installation, provision the database, configure the environment and
domain, apply migrations, and verify HTTPS and proxy settings. At `/login`,
resolve pending checks and create the owner when the setup form appears.
For a disposable local development database, the optional seed
creates demo accounts and sample data instead:

```bash
npx prisma db seed
```

> **The seed deletes existing domain data from the configured database.** It
> refuses to run when `NODE_ENV` or `VERCEL_ENV` is `production`.
> Use a disposable development database and
> read the [seed configuration](docs/getting-started.md#4-create-the-owner-or-optional-demo-accounts)
> before running it.

| Role | Login | Credential |
| --- | --- | --- |
| Owner (`ADMIN`) | `admin@demo.com` | Password: `demopass123456` |
| Supervisor | `supervisor2` on a mobile terminal | PIN: `100002` |
| Service (`STAFF`) | `staff3` on a mobile terminal | PIN: `100003` |

Staff PINs contain six digits and are shown only once when created or
regenerated. To sign in as seeded staff, first request browser authorization and
approve the request as owner, choosing a mobile terminal. These credentials are
for local demo data only. Never run the destructive demo seed on a real installation.

### 5. Start the app

```bash
npm run dev
```

For access from another device on the local network, run
`npm run dev -- --hostname 0.0.0.0 --port 3000` and open
`http://<server-LAN-IP>:3000` from that device. PostgreSQL can remain bound to
localhost; browsers connect to the app server.

Open [localhost:3000](http://localhost:3000). On a fresh installation create
the owner first; seeded development databases can use the demo credentials above.

## Usage

1. As the owner, open **Ajustes → Access** to create staff accounts,
   configure Supervisor and Service permissions, and approve each staff browser.
   Share each generated PIN securely; it appears only once.

2. Review the active jornada (cash shift), or open one with a bill/coin count.
   Use **Recuento** for interim counts and save a new recount with a reason
   when a correction is needed. Saved counts cannot be edited or deleted.

3. Check supplies, recipes and menu prices in Inventario and Menú.

4. Open Ventas and choose an account. Add the products to that account.

5. Use **Cerrar cuenta** to settle in cash or by transfer. Use **A deuda** to
   assign selected unpaid sales to a customer for later collection.

6. Register expenses and salary payments with their payment method. Collect
   fiado through Deudores while a jornada is open.

7. Resolve unpaid accounts, count the cash and close the jornada.

See [Modules](docs/modules.md) for screen flows and
[Business rules](docs/business-rules.md) for payment and cash calculations.

Lists use server-side pagination with 10 records per page by default and choices
of 10, 20 or 50. Below the desktop navigation breakpoint, pagination stays above
the bottom navigation and appears only when more than one page exists. Jornada
is available from the mobile user menu. [Pagination](docs/pagination.md) explains
list navigation, filters and exports.

Keyboard focus stays within the list or embedded picker when the mobile page
selector closes or the view changes between mobile and desktop. Pagination
regressions also cover delayed requests, page clamping, desktop size selectors
and outside interaction. See [Testing](docs/testing.md#pagination-focus-regressions)
for the cases and focused command; the report for a specific run determines its
result.

## Development and checks

GitHub Actions runs lint, all Vitest suites, browser E2E, build and dependency audit
only in `lm-vicente-j/comal-core`, for PRs targeting `main`, pushes to `main`,
and manual runs from `main`. High/critical audit findings and ordinary test
failures block their checks. See [CI checks](docs/testing.md#continuous-integration).

Tests are grouped under `tests/unit`, `integration`, `property`, `fuzz`,
`adversarial`, `e2e` and `benchmarks`; shared support lives in `tests/helpers`.
Pure tests run without PostgreSQL:

```bash
npm run lint
npm run test:unit
```

For suites that use PostgreSQL, configure separate integration and browser test
databases, then prepare their schema. Fixtures delete data in those databases.

```bash
npm run test:setup
npm test                       # Every Vitest suite; excludes E2E and benchmarks
npm run test:integration
npm run test:property
npm run test:fuzz
npm run test:adversarial
npx playwright install --with-deps chromium # First Linux browser setup
npm run test:e2e
```

Generated suites use seed 60, 200 pure examples and 30 database scenarios per
property. `npm run test:generated:stress` uses 2,000 and 200 respectively.
`FC_SEED`, `FC_PATH` and `FC_NUM_RUNS` support replay and explicit run budgets.
See [Testing](docs/testing.md) for focused commands and PowerShell examples.

Database suites execute sequentially. Benchmarks reset the integration database;
run `npm run test:benchmarks` separately from every other database suite. Windows
browser tests use installed Microsoft Edge; other platforms use Playwright Chromium
or `CHROMIUM_EXECUTABLE_PATH`.

Reports, screenshots, traces, benchmark measurements and generated counterexamples
are stored under the ignored `ci_results/` root. CI uploads that root for each test
job and retains the artifacts for seven days. The
[SSE regression guide](docs/testing.md#server-driven-synchronization-72-2026-12-03)
describes selective updates, idle terminals, desktop/mobile POS and three-terminal
debt confirmation. Use the GitHub Actions run and its artifacts to assess the
exact commit under review.

`npm run build` applies database migrations before building the app.
It changes the selected database. See [Deployment](docs/deploy.md)
before building against a shared database.

## Documentation

| Document | Purpose |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Components, data flow, transactions and runtime boundaries |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Pull requests, commit format, Semantic Versioning and release checklist |
| [TECHNICAL.md](TECHNICAL.md) | Development conventions and documentation maintenance |
| [CHANGELOG.md](CHANGELOG.md) | Curated changes following Keep a Changelog |
| [docs/getting-started.md](docs/getting-started.md) | Environment, setup, demo seed and scripts |
| [docs/modules.md](docs/modules.md) | Routes, screens, desktop/mobile behavior |
| [docs/pagination.md](docs/pagination.md) | Shared list contract, navigation state, controls and exports |
| [docs/business-rules.md](docs/business-rules.md) | State changes, formulas, validation and known limits |
| [docs/actions.md](docs/actions.md) | Exported domain actions, schemas and supporting helpers |
| [docs/database.md](docs/database.md) | Models, relations, dates, money and connection URLs |
| [docs/auth.md](docs/auth.md) | Login, sessions, route and action permissions |
| [docs/middleware.md](docs/middleware.md) | Request interception in `proxy.ts` |
| [docs/realtime.md](docs/realtime.md) | Operational synchronization, SSE protocol and topic permissions |
| [docs/testing.md](docs/testing.md) | Test suites, generated profiles, setup, artifacts and blocking regressions |
| [docs/access-validation.md](docs/access-validation.md) | Authentication, role and device test coverage |
| [docs/deploy.md](docs/deploy.md) | Build, migrations and deployment configuration |

## Support and contributions

Use [GitHub Issues](https://github.com/lm-vicente-j/comal-core/issues) to report a
bug or propose a change. Include reproduction steps, expected and actual
behavior, and relevant environment details. Remove credentials and customer data
from logs and examples.

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [Technical notes](TECHNICAL.md)
before opening a pull request. Open focused pull requests against `main`, run
the checks relevant to your change, and update affected documentation and
[CHANGELOG.md](CHANGELOG.md) when changing behavior, routes, schemas, or action
contracts.

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
