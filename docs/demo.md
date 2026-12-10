# Deploy and try the Amplify demo

The `demo` branch runs Comal on Amplify Gen 3 with managed PostgreSQL and Node.js
24. It keeps Comal's Auth.js login, staff PINs, terminal approval and permissions.
Amplify's separate email/password sign-in is disabled in `amplify.jsonc`.

Use a dedicated demo app and database. The accounts below are public, and all
visitors share the same fictitious business data. Set `COMAL_DEMO=true` only for
this app. Initialization requires an empty installation; subsequent deployments
preserve demo records and terminal approvals.

## Deploy from GitHub

1. In Amplify, select the repository and the **demo** branch. For a new app,
   Amplify deploys this branch to the environment named **production**.
2. Set the app name to `comal-demo`, the root directory to `./`, and the framework
   to **Next.js**. Enable **Add a database and authentication** and keep the
   automatically created IAM role.
3. Use the build settings committed in `amplify.jsonc`:

   | Setting | Value |
   | --- | --- |
   | Install | `npm ci` |
   | Build | `npm run demo:build` |
   | Output directory | `.amplify` |

4. Add these variables to the **production** environment:

   | Variable | Value | Secret |
   | --- | --- | --- |
   | `COMAL_DEMO` | `true` | No |
   | `AUTH_URL` | The app's exact HTTPS origin, without a path | No |
   | `AUTH_TRUST_HOST` | `true` | No |
   | `AUTH_SECRET` | An independent random value of at least 32 characters | Yes |
   | `PIN_LOOKUP_SECRET` | A different random value of at least 32 characters | Yes |
   | `INSTALLATION_SECRET` | A third random value of at least 32 characters | Yes |

   Run `openssl rand -hex 32` separately for each secret. Select **Secret** and
   make these values available to both the build and server runtime (`ALL` scope
   in the CLI). Keep `PIN_LOOKUP_SECRET` stable. Do not use `NEXT_PUBLIC_` names
   or set `NODE_ENV=development`.

   If the creation screen does not show the assigned URL or secret settings,
   create the app first. Then add the values under **Environment variables →
   Add → Manual** and redeploy. Preparation stops before loading demo data if a
   required secret is missing.
5. Choose **Create and Deploy** or **Redeploy**, then check the migration and
   build logs. Open `/login` and `/demo` on the hostname set in `AUTH_URL`.

Amplify supplies the backend bindings, including `AMPLIFY_BACKEND_BRANCH_ARN`,
`AMPLIFY_DATABASE_HOST`, `AMPLIFY_DATABASE_PORT` and `AMPLIFY_DATABASE_NAME`.
Do not override them or store a temporary database token in `DATABASE_URL`.
The server's role needs the permissions listed in
[AWS's database connection guide](https://docs.aws.amazon.com/amplify/latest/userguide/backend-database-connect.html).

The creation checkbox provisions the backend. To add one to an existing app,
follow [AWS's add-backend flow](https://docs.aws.amazon.com/amplify/latest/userguide/backend-add-remove.html);
a Git push alone does not create it. Before a CLI deployment, make sure the
`name` in `amplify.jsonc` matches the app's actual name.

Preview environments have separate databases, variables and secrets. Configure
an explicit `AUTH_URL` for each environment. Comal accepts only that canonical
origin, so use its hostname when opening the app. Verify the deployed proxy's
host and protocol headers if `/login` reports an origin mismatch.

## Resolve a misdirected request

For HTTP 421, first check that `AUTH_URL` matches the HTTPS origin in the browser
and that `AUTH_TRUST_HOST=true` is set in the deployed environment. Redeploy after
changing either value.

The demo build also restores the public `Host` at Amplify's middleware HTTP
boundary. Adapter 1.1.0 restores it in the application server but leaves the
internal transport host in middleware. Comal accepts the restored host only when
Amplify's forwarded hostname and HTTPS protocol pass the existing canonical
origin checks. Foreign hosts, header lists and contradictory forwarding values
remain rejected. Other hosting paths keep their existing validation.

Use `npm run demo:build` as the deployment build command so this step runs after
the official adapter. The final log line is
`Amplify middleware public-host restoration installed.` The build checks the
adapter version and entrypoint before adding the workaround; review it when
upgrading the adapter.

## Recover a failed migration deployment

Amplify runs each migration in its own transaction. Its generated SQL must not
contain top-level `BEGIN`, `COMMIT` or equivalent transaction boundaries.
The generator removes those wrappers while preserving quoted function bodies
and the original Prisma files and checksums.

If deployment stops at
`20260720154500_remove_auto_closed_jornada_status`, deploy the corrected `demo`
branch. Keep the 15 successfully applied migrations and their history intact.
The pending migration accepts two known states: it rebuilds the enum if
`AUTO_CLOSED` still exists, or continues if the enum already contains only `OPEN`
and `CLOSED`. It records the matching Prisma history row once, including when a
transaction-boundary failure has already persisted that row.

Unexpected enum labels, temporary types or a mismatched column type stop the
migration for inspection. Do not delete migration history, reset the database
or manually mark the file as applied to bypass that check. Inspect the database
logs for the failed deployment before taking further action.

Only unrecorded migrations can be corrected in place. Amplify checks the content
of applied files; editing one causes a checksum error. A successful retry keeps
the applied files unchanged and resumes the pending migrations.

## Try two devices on one computer

Open `/demo` in Chrome or Edge. The **Caja** panel uses the browser's normal
session. **Mesero** uses a separate, temporary cookie and storage context, so the
two panels can sign in independently.

| Account | Initial credentials |
| --- | --- |
| Owner | `admin@demo.com` / `demopass123456` |
| Waiter | Mobile terminal, username `mesero`, PIN `123456` |
| Supervisor | Mobile terminal, username `supervisor`, PIN `654321` |

The initial data includes four products, supplies, four customers, an open shift
with $500 in opening cash, and a $50 debt for Ana Demo.

1. **Approve the waiter terminal.** Sign in as the owner in Caja. In Mesero,
   choose **Autorizar dispositivo → Solicitar acceso**. In Caja, open **Access →
   Dispositivos**, match the request code, enter a device name and approve it as
   **Móvil**. Continue in Mesero and sign in with the waiter account.
2. **Take and collect an order.** Select **Mesas → 1** in both panels. Add a taco
   in Mesero and confirm that Caja shows the $25 order. Collect it in Caja, enter
   the cash received and confirm that Mesero's open account clears.
3. **Collect a debt.** Open Deudores in both panels, collect Ana Demo's $50 debt
   in Caja and confirm that it disappears in Mesero. To repeat the exercise,
   create another customer account and convert its order to debt.
4. **Revoke access.** In Caja, revoke the Mesero terminal under **Access →
   Dispositivos**. Its next synchronization check returns Mesero to login while
   the owner stays signed in.

Reloading or leaving `/demo` discards Mesero's temporary session and requires a
new terminal approval. For persistent sessions, use two browser profiles, a
normal and a private window, or two physical devices. Two normal tabs share
cookies and represent one device. Unsupported browsers show instructions for
using separate profiles instead of loading two panels with shared credentials.

Use browser receipt printing. The cloud server cannot reach a visitor's LAN
printer, and direct network printing is disabled in demo mode.

## Migration and synchronization behavior

`npm run demo:migrations` generates `migrations/` from `prisma/migrations/`.
Each Amplify file applies the schema change and records its original Prisma name
and SHA-256 checksum in the same transaction. Comal's startup checks still verify
the original migration inventory. The generated SQL revokes Data API access to
Comal's public tables, sequences and functions; authorized server actions handle
application reads and writes.

After adding a Prisma migration, run `npm run migrations:manifest` and
`npm run demo:migrations`, then commit both inventories and the SQL. Do not edit
an applied migration. The build checks generated files against their sources.

Amplify applies migrations before building. `demo:prepare` verifies the schema
and initializes the small dataset once under an advisory transaction lock. With
local PostgreSQL, it first applies Prisma migrations. It does not run the large,
destructive development seed in `prisma/seed.ts`. The AWS connector refreshes
credentials for new connections and rotates pooled connections before the
relay's session limit.

Visible demo dashboards make an authenticated `/api/demo/sync` request every
three seconds. The endpoint validates current user and terminal access, then
returns an opaque revision of committed rows. A changed revision refreshes the
existing views and debt confirmations through their authorized reads. Hidden
tabs stop polling; failed requests back off and revoked sessions stop retrying.
This scans the small demo dataset and supports separate serverless instances.

Without `COMAL_DEMO=true`, the demo page and sync endpoint are disabled. Ordinary
mode uses the existing SSE transport and denies framing. Demo mode permits only
same-origin framing for the workbench.

## Verify locally

Use Node.js 24 and an isolated PostgreSQL database. Set the variables above plus
`DATABASE_URL` and `DIRECT_URL`; for local development, set
`AUTH_URL=http://localhost:3000`. Run `npm run demo:prepare`, then `npm run dev`.
`npm run demo:build` creates the deployable bundle in `.amplify`.

Run the focused checks:

```bash
npm run test:unit -- tests/unit/amplify-transactions.test.ts tests/unit/demo-config.test.ts tests/unit/demo-sync.test.ts
npm test -- tests/integration/demo.test.ts
npm test -- --config vitest.amplify.config.ts
npm run demo:build
npm test -- --config vitest.amplify-host.config.ts
npm run demo:test:e2e
```

The integration suite requires `TEST_DATABASE_URL`; the migration-recovery suite
requires `AMPLIFY_MIGRATION_TEST_DATABASE_URL`. Each database name must end in
`_test`. Browser tests require `E2E_DATABASE_URL` ending in `_test_e2e`, with an
optional `CHROMIUM_EXECUTABLE_PATH`. These suites erase their selected test data.

Build with `COMAL_DEMO=true` before running the browser suite. It serves the
production build at `http://localhost:3140` with fixture secrets and installs the
generated Amplify SQL before testing terminal approval, ordering, collection,
cross-connection updates and revocation. The migration suite checks atomic
rollback and recovery from the reported partial deployment. Local checks do not
verify AWS provisioning, IAM permissions or the final hosting proxy.

The middleware suite launches the generated Amplify compute bundle twice. It
reproduces HTTP 421 with the official entrypoint, then checks that the restored
canonical request passes while foreign forwarding headers still fail. It needs
a completed demo build and permission to open local sockets and child processes.

Further reading: [AWS app creation](https://docs.aws.amazon.com/amplify/latest/userguide/deploy-your-app-app.html),
[Next.js adapter](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html),
[SQL migrations](https://docs.aws.amazon.com/amplify/latest/userguide/backend-data.html),
[secret management](https://docs.aws.amazon.com/amplify/latest/userguide/environment-secrets.html)
and [iframe storage isolation](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/IFrame_credentialless).
