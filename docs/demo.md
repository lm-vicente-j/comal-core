# Amplify demo

The `demo` branch targets the new Amplify service (Gen 3), with its integrated
PostgreSQL backend. It uses Node.js 24 and keeps Comal's Auth.js login, PINs,
terminal approval, permissions and transaction checks. The Amplify authentication
service is unused and its email/password login is disabled in `amplify.jsonc`.

This is a public demonstration with shared fictitious data and documented login
credentials. Use a dedicated empty app/database. Never enable `COMAL_DEMO` on a
real installation. Initialization refuses an existing non-demo installation;
redeployments preserve an initialized demo's records and terminal approvals.

## Deploy from the console

1. Push the `demo` branch to your GitHub repository and select that branch in
   Amplify. The initial app creation from the console deploys to the environment
   named `production`; that name does not make this a real business installation.
2. Name the app `comal-demo` (or another available name), keep root `./`, select
   Next.js, and enable **Add a database and authentication**. Keep Amplify's
   automatically created IAM role. Comal's server requires the backend connection
   permissions described in the database connection documentation below.
3. Use the committed `amplify.jsonc` build settings: install `npm ci`, build
   `npm run demo:prepare && npx --no-install @aws-amplifygen3/adapter-nextjs`, output
   `.amplify`. Do not use the older Amplify Hosting `amplify.yml` workflow.
4. Configure these variables for the environment before its successful build:

   | Variable | Value | Secret |
   | --- | --- | --- |
   | `COMAL_DEMO` | `true` | No |
   | `AUTH_URL` | Exact assigned HTTPS origin or configured custom domain, with no path | No |
   | `AUTH_TRUST_HOST` | `true` | No |
   | `AUTH_SECRET` | Independent random value of at least 32 characters | Yes |
   | `PIN_LOOKUP_SECRET` | Another random value of at least 32 characters; keep stable | Yes |
   | `INSTALLATION_SECRET` | Another random value of at least 32 characters | Yes |

   Generate each secret separately with `openssl rand -hex 32`. Use Amplify's
   **Secret** option and make them available to both build and server runtime
   (scope `ALL` in the CLI). These are Comal secrets, so do not give them the
   backend-only scope or a `NEXT_PUBLIC_` prefix. Do not set `NODE_ENV=development`.

   If the initial creation screen does not expose environment variables or the
   assigned URL yet, create the app, then configure them in **Environment
   variables** and redeploy. The preparation script fails before creating demo
   data when its required secrets are missing. Take `AUTH_URL` from the app's
   actual URL; its name can have an availability suffix.

   Amplify supplies `AMPLIFY_BACKEND_BRANCH_ARN`, `AMPLIFY_DATABASE_HOST`,
   `AMPLIFY_DATABASE_PORT`, `AMPLIFY_DATABASE_NAME` and the other backend bindings.
   Do not override those or copy a temporary database token into `DATABASE_URL`.
5. Create/deploy and inspect the migration and build logs. Open `/login` and
   `/demo` on the exact `AUTH_URL` hostname. Other deployment hostnames are rejected
   by Comal's canonical-host checks. If login reports a proxy-header mismatch,
   inspect the actual hosting headers; do not disable those checks.

For a console-created app the checkbox creates the backend. If you instead add
the backend later, a Git push alone does not create it: follow AWS's add-backend
flow with `aws amplifygen3 app edit --app <name> --backend add` or a CLI deployment.
Set the `name` in `amplify.jsonc` to your app's actual name before using CLI deploys.

Preview environments have separate databases, variables and secrets. Configure an
explicit canonical `AUTH_URL` for a preview too. Do not assume a preview shares
production data, users or terminal authorizations.

## Try two devices on one computer

Open `/demo` in Chrome or Edge. Caja uses the browser's ordinary session;
Mesero uses a credentialless iframe with separate cookies and storage. The
browser support check prevents loading the second ordinary session as if it were
an independent device in unsupported browsers.

| Actor | Login |
| --- | --- |
| Owner | `admin@demo.com` / `demopass123456` |
| Waiter | Mobile terminal, username `mesero`, PIN `123456` |
| Supervisor | Mobile terminal, username `supervisor`, PIN `654321` |

The initial dataset contains four products, supplies, four customers, an open
shift with $500 opening cash, and a $50 debt for Ana Demo.

1. Sign in as the owner in Caja. In Mesero, choose **Autorizar dispositivo →
   Solicitar acceso**. In Caja → Access → Dispositivos, match the code, enter a
   name and approve it as **Móvil**. Continue in Mesero and sign in with its PIN.
2. In both panels choose **Mesas → 1**. Add a taco in Mesero. Check that Caja
   receives the $25 order without reloading the document. Charge it in Caja,
   enter the received cash, and verify that Mesero's open account clears.
3. Open Deudores in both panels. Charge Ana Demo's $50 debt in Caja and check
   that it disappears in Mesero too. This debt exists only until someone pays it;
   create another customer account and convert it to debt to repeat the flow.
4. In Caja → Access, revoke the Mesero terminal. Its next synchronization request
   validates the current terminal and sends it back to login. The owner stays in.

Reloading or leaving `/demo` discards the Mesero iframe's temporary cookies. It
needs a new terminal approval afterward. For sessions that survive a reload,
use two browser profiles, normal and private windows, or two physical devices.
Two ordinary tabs share authentication cookies and represent one device.

## How deployment and synchronization work

`migrations/` is generated from the unchanged SQL in `prisma/migrations/`. Each
Amplify migration also records the original Prisma name and SHA-256 checksum in
`public._prisma_migrations` in the same transaction. Comal therefore retains its
existing startup checks. The generated files revoke Data API role access to
Comal's tables, sequences and functions; access continues through authorized
server actions. No Comal data is read through the public Amplify client SDK.

After intentionally adding an application migration, run
`npm run migrations:manifest` and `npm run demo:migrations`, then commit both
inventories and the generated SQL. Do not edit previously applied migrations.
The build checks generated SQL against its original sources.

Amplify applies the SQL before building. `demo:prepare` checks the schema and
initializes the small dataset once under an advisory transaction lock. In a
local PostgreSQL setup it first applies the normal Prisma migrations. It never
runs the large, destructive development seed in `prisma/seed.ts`.

The database connector obtains and refreshes temporary AWS credentials for new
pool connections. It retains certificate verification and rotates pooled
connections before the relay's session lifetime limit.

Only demo mode uses bounded `/api/demo/sync` requests every three seconds while
a dashboard is visible. The endpoint checks the current session/terminal and
returns an opaque revision of committed PostgreSQL rows. On a changed revision,
existing views and open debt confirmations refresh from their authorized reads.
Hidden tabs stop polling; failed requests back off and revoked sessions stop.
This supports different serverless instances without a permanent SSE connection.
It scans the small demo tables and is not intended for large production datasets.
Without `COMAL_DEMO=true`, the application retains the existing SSE transport and
disables the demo page and sync endpoint. Demo mode allows same-origin framing
for the two panels; ordinary builds retain `X-Frame-Options: DENY`.

Cloud hosting cannot reach a receipt printer on a visitor's LAN. Use browser
printing in this demo. Host and forwarded-header behavior still needs checking
on the final Amplify URL; a successful local build does not validate AWS IAM,
database provisioning or the deployed proxy.

## Verify locally

With Node.js 24 and an isolated PostgreSQL database, set the variables above,
plus `DATABASE_URL` and `DIRECT_URL`, and run `npm run demo:prepare` followed by
`npm run dev`. For a local origin use `AUTH_URL=http://localhost:3000`.
`npm run demo:build` emits the actual Amplify deployment bundle under `.amplify`.

Automated checks:

```bash
npm run test:unit -- tests/unit/demo-config.test.ts tests/unit/demo-sync.test.ts
npm test -- tests/integration/demo.test.ts
npm run demo:build
npm run demo:test:e2e
```

Integration tests require `TEST_DATABASE_URL` with a name ending in `_test`.
Browser tests require `E2E_DATABASE_URL` ending in `_test_e2e`, and optionally
`CHROMIUM_EXECUTABLE_PATH`. Both erase their selected test database. The browser
suite uses the production build; compile with `COMAL_DEMO=true` first. It serves
that build locally with the fixture secrets and `http://localhost:3140` origin.
The browser setup installs the generated Amplify SQL before exercising the real two-panel
authorization, order, collection, cross-connection update and revocation flows.

AWS references: [create an app](https://docs.aws.amazon.com/amplify/latest/userguide/deploy-your-app-app.html),
[Next.js adapter](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html),
[database connections and IAM permissions](https://docs.aws.amazon.com/amplify/latest/userguide/backend-database-connect.html),
[migrations](https://docs.aws.amazon.com/amplify/latest/userguide/backend-data.html),
[secrets](https://docs.aws.amazon.com/amplify/latest/userguide/environment-secrets.html).
The iframe storage lifecycle is documented by
[MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/IFrame_credentialless).
