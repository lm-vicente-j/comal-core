# Deployment

Comal Core can run on your own Next.js server or on Vercel with PostgreSQL.
This guide includes the Vercel/Supabase connection pattern. The repository has
no application Docker setup or deployment CI workflow. Repository checks use
disposable PostgreSQL service containers, including an isolated browser-test job. For development, use
[Getting started](getting-started.md).

## Install and build

On a self-hosted server, use Node.js `26.14.0` LTS, pinned in [`.nvmrc`](../.nvmrc).
With nvm, run `nvm install` and `nvm use` in the repository root before building.

```bash
npm ci
npm run build
npm start
```

Installation generates the Prisma client through `postinstall`.
Use a PostgreSQL build with ICU support for the CRM's Spanish collation.
The build checks the committed migration inventory, then runs
`npx prisma migrate deploy && next build`. It needs a reachable migration database
and can change its schema. A failed migration stops the build. The build does
not run the demo seed.

Serve your build with `npm start`. It runs `scripts/server.mjs`, which validates
original HTTP headers before Next.js handles the request. `npm run dev` uses the
same guard. Behind a local reverse proxy, bind to loopback with
`npm start -- --hostname 127.0.0.1 --port 3000`. You can also set `PORT`.
Direct `next start` or `next dev` bypasses this guard and allows Next to normalize
some URLs before validation. Vercel manages its runtime separately.

## Security headers

[next.config.ts](../next.config.ts) attaches these headers to all routes
(`/:path*`). The proxy adds HSTS only when the canonical origin is valid and uses
HTTPS:

| Header | Value | Purpose |
| --- | --- | --- |
| `Strict-Transport-Security` | `max-age=63072000` (HTTPS only) | Enforces HTTPS connections |
| `X-Frame-Options` | `DENY` | Prevents clickjacking by disabling frame embedding |
| `X-Content-Type-Options` | `nosniff` | Blocks MIME type sniffing |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Limits referrer leakage on cross-origin requests |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` | Restricts browser device capabilities |
| `X-DNS-Prefetch-Control` | `on` | Controls DNS prefetching |

## Environment

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Runtime Prisma/pg connection |
| `DIRECT_URL` | Prisma CLI migration connection. Defaults to `DATABASE_URL` |
| `PREVIEW_DATABASE_URL` | Vercel Preview runtime connection to an isolated database |
| `PREVIEW_DIRECT_URL` | Vercel Preview migration connection. Defaults to `PREVIEW_DATABASE_URL` |
| `AUTH_URL` | Required canonical public origin, including in Preview |
| `AUTH_SECRET` | At least 32 characters for JWT session encryption |
| `PIN_LOOKUP_SECRET` | Independent server HMAC key of at least 32 characters for PIN lookup; retain across deployments |
| `INSTALLATION_SECRET` | Server-only secret required by one-time first-owner setup |
| `AUTH_TRUST_HOST` | Exact `true` or `false`; HTTPS requires `true` and single, matching forwarded headers |

In the documented Supabase pattern, runtime uses a transaction pooler
(typically port 6543), while migrations use a session/direct connection
(typically port 5432). Use the provider's actual connection strings.
[Database](database.md) explains which process reads each URL.

Configure `DATABASE_URL` and `DIRECT_URL` for the Production target in Vercel.
Configure the `PREVIEW_` variables only for Preview, using credentials that can access
only the isolated preview database. Both the app and Prisma migrations use the
`PREVIEW_` variables when `VERCEL_ENV=preview`. Set `PREVIEW_DIRECT_URL` when the
runtime connection uses a transaction pooler. Vercel selects the Node.js major
declared in `package.json` and manages minor and patch updates. The demo seed
(`prisma/seed.ts`) is strictly blocked in
production environments (`NODE_ENV=production` or `VERCEL_ENV=production`).

Set `INSTALLATION_SECRET` to a strong, unique server environment value before the
first owner setup. Do not expose it through a `NEXT_PUBLIC_` variable. After
migrations finish, the first owner enters this secret at `/login` with a name,
email and password of at least 12 characters. Setup creates one owner and does
not sign in automatically. Eligibility is persisted; deleting users or a
database outage does not reopen setup. The owner always signs in with email and
password. Use the server-side owner recovery command to reset the existing
owner's credentials with `npx tsx scripts/recover-owner.ts`; the command verifies
the existing initialized installation, increments the credential version and
writes an audit record. It does not create another account or reset installation
state.

Staff use unique six-digit personal PINs. Each staff browser must request owner
approval and be registered as a fixed or mobile terminal before staff can sign
in. Use HTTPS in deployment so terminal authorization cookies remain secure.
HTTP requires an explicitly configured `localhost`, `127.0.0.1`, or `[::1]`
origin. Development also permits private LAN IPs: IPv4 10/8, 172.16/12, and
192.168/16, plus IPv6 ULA and link-local addresses. Session and terminal cookies
are HttpOnly and host-only, with no Domain attribute. HTTPS cookies use Secure.

## Canonical domain, DNS and TLS

Set `AUTH_URL` to one origin, such as `https://pos.example.com` or
`https://pos.example.com:8443`. Omit paths, credentials, queries, and fragments.
The app normalizes a trailing slash and default ports. Set the exact domain or
stable Preview alias before building or starting the app. This is required in
Preview too; `VERCEL_URL`, `NEXTAUTH_URL`, Host, and forwarded headers are not
fallbacks.

Publish DNS A/AAAA records for the server's public addresses, or a CNAME for the
provider's hostname. Remove stale AAAA records when IPv6 is unavailable. Install
and renew a certificate for the exact hostname. Verify HTTPS from outside the
server network with `curl -I https://pos.example.com/login`, keeping certificate
checks enabled.

For private LAN names, install a private CA's root certificate on every staff
device, or use a publicly trusted certificate with suitable DNS. Staff must not
bypass certificate warnings. The app validates origins and headers; verify DNS,
reachability, certificate trust, and the TLS chain externally.

For TLS termination, set `AUTH_TRUST_HOST=true`. Configure the proxy to:

- Overwrite `Host`, `X-Forwarded-Host`, and `X-Forwarded-Proto` with the canonical
  public values. Replace client values instead of appending to them.
- Remove `Forwarded`.
- Block direct public access to the internal Next.js port.

`Host` must match `AUTH_URL`, including the effective public port, even over an
HTTP upstream connection. Lists, conflicting ports or protocols, and foreign
hosts return HTTP 421 without a redirect. Headers do not authorize owner creation.

Example nginx, with Next.js listening only on loopback port 3000:

```nginx
server {
    listen 443 ssl;
    server_name pos.example.com;
    ssl_certificate /etc/letsencrypt/live/pos.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/pos.example.com/privkey.pem;
    location = /api/events {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 300s;
        proxy_set_header Host pos.example.com;
        proxy_set_header X-Forwarded-Host pos.example.com;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Forwarded "";
        proxy_set_header X-Forwarded-For $remote_addr;
    }
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host pos.example.com;
        proxy_set_header X-Forwarded-Host pos.example.com;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Forwarded "";
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}
```

Reject unknown server names in a separate default server. Include any nondefault
public port in both host headers and `AUTH_URL`. Configure any port-80 redirect at
the proxy; the app rejects incompatible hosts without redirecting them.

On Vercel, add the canonical domain in Project Settings → Domains and complete
the DNS and certificate checks. For each target, set
`AUTH_URL=https://your-domain.example`, `AUTH_TRUST_HOST=true`, independent
secrets, and the correct database variables. Use Vercel's HTTPS edge and verify
that its original `Host` and single forwarded host/protocol values match
`AUTH_URL`. Only the configured origin is accepted.

If the platform supplies different headers, place a controlled edge proxy in
front of the app to enforce these rules. Managed platforms may normalize URLs
before invoking app code. To guarantee 421 without a redirect, the edge must
reject foreign hosts first, including on `/login/` and repeated-slash paths.
Verify this externally. The local Node guard cannot run as a Vercel function.

## Installation sequence and diagnostics

1. Provision an empty PostgreSQL database.
2. Set runtime and migration URLs, `AUTH_URL`, host trust, and independent secrets.
3. Apply committed migrations with `npx prisma migrate deploy`; build does this too.
4. Verify public HTTPS, DNS, proxy headers, and internal-port access restrictions.
5. Open `/login`, resolve pending checks, and create the owner with the installation
   secret.
6. Sign in with the owner's email and password, then authorize staff browsers.

On each request, `/login` checks the runtime connection, all release migrations
and checksums, failed or unfinished migrations, installation marker, canonical
origin, secrets, and host/TLS settings. Readiness is not cached across requests.

Next.js output tracing includes migration SQL for managed hosting. Include
`prisma/migrations` in custom runtime packages too. The committed
`lib/migration-manifest.json` defines the required inventory and checksums, even
if packaging omits files. Build verifies the manifest against the checkout. After
an intentional migration change, review the SQL, run `npm run migrations:manifest`,
and commit both. Git attributes enforce LF endings, including on Windows with
`core.autocrlf=true`, to keep checksums stable.

Runtime checks every manifest entry and SQL file. Missing or changed files block
operations even when their database history is also absent. Migration and
bootstrap data checks use `public`, matching the ORM regardless of `search_path`.
A missing installation marker requires administrative restoration; it cannot
reopen setup.

The page shows one of three states:

| State | Page |
| --- | --- |
| `NOT_CONFIGURED` | Sanitized diagnostics with steps to resolve pending checks |
| `READY_FOR_ADMIN_SETUP` | Only the first-owner form |
| `READY_FOR_LOGIN` | Normal login |

Diagnostics remain available without `AUTH_URL` or secrets, before Auth.js runs.
A foreign `Host` still receives 421 when the canonical origin is valid. While
critical configuration is incomplete, other operations return 503, including
sessions and callbacks. Existing sessions cannot bypass these checks.
Diagnostics exclude SQL exceptions, connection strings, secrets, and configured
domain values.

`INSTALLATION_SECRET` is required only while the existing empty-installation
rules permit setup. Populated installations and initialized markers remain
ineligible after users are deleted. Setup retains its advisory transaction lock,
Serializable isolation, and persistent initialization marker.

Set `AUTH_URL` before deploying an update. For a domain move, update DNS, TLS, and
proxy headers, then deploy or restart with the new origin. Accounts and
installation state remain intact. Users must sign in and authorize staff
browsers again because host-only cookies do not transfer between domains. Keep
the database and installation marker unchanged.

## Database setup

The committed migrations are intended only for fresh installations on an empty
database. Use PostgreSQL with ICU support for CRM name ordering.

Run `npx prisma migrate deploy` to install the schema and custom SQL, including
the cash-count immutability trigger. `npm run build` runs this command too.
Schema push alone does not install the trigger. The optional demo seed runs
separately and is intended for disposable development databases.

## Runtime behavior

Each app instance can open four database connections. Connections have a
three-second establishment limit. Runtime queries have a ten-second client read
deadline and PostgreSQL statement timeout, enforced even when the database URL
sets timeout parameters. These limits bound diagnostic requests when the database
stops responding. Size connection capacity for all running instances.

Visible terminals synchronize operational changes over an authenticated SSE
stream (`GET /api/events`). Debt changes include bounded current-account
snapshots for open confirmations. Mutations use Server Actions; initial and
recovery debt reads use authenticated, uncached `GET /api/debts/:customerId`.
Other reads use Server Actions and RSC. Established idle dashboard connections do not query the database
periodically; keepalive comments are sent every 25 seconds.

Run writes and SSE connections in the same long-running Node.js process.
Notifications and revocations are process-local; separate application workers
or serverless instances do not share them. A resync after reconnecting to a
different process does not provide live delivery between processes. See
[Operational synchronization and SSE](realtime.md) for connection limits,
reconnect behavior and proxy requirements.

CLABE, cash-count tolerance, receipt metadata/logo, LAN printer configuration and
authorized terminal names/types are stored in the database. Optional local display
labels, receipt print modes and paper-width overrides stay in each browser.
Saved counts retain the tolerance in effect at their cutoff;
changing settings does not recalculate past counts.
New physical counts accept coins starting at 50 cents. The shared form/parser
catalog enforces this rule without a database migration or changes to stored
historical counts. Sales, change and expected cash retain integer-cent precision.
Authenticated operators with the operational reports capability query current data when requested.

For local hosting, browsers must reach the app server through the local network.
The server needs PostgreSQL. Local hosting does not add recovery when a
connection fails. It does not add automatic backups.

Bank reconciliation is not implemented. Jornadas do not close automatically.

### Receipt printers

Browser printing supports 58/80 mm receipts and PDF output. Select the matching
paper width in business settings or override it per browser. The paid-receipt
dialog uses the same styles as browser print output. Long printouts paginate on
297 mm pages.

Direct ESC/POS printing connects from the app server to a saved private or loopback
IPv4 address and TCP port, 9100 by default. The server must share a reachable
network with the printer; a cloud-hosted server cannot reach a printer on a
terminal's private LAN. Use browser printing when that route is unavailable.
Printer settings and the network test ticket require owner authorization.
The test ticket never opens the cash drawer.

Apply the receipt collection and drawer-claim migrations before serving requests.
A paid receipt keeps the full `R-<receiptCollectionId>` folio across reprints.
The drawer claim is saved before TCP transmission; after an uncertain failure,
retrying prints without another drawer pulse. Kitchen orders and kitchen displays
are outside the implementation.

## Verify the deployment

Check these flows in the intended environment:

1. Owner email/password login and first-owner setup on a fresh disposable database.
2. Staff login with six-digit PINs from owner-authorized fixed and mobile browsers.
3. Review role permissions and confirm direct server requests enforce them.
4. Open a jornada with bills and coins, including $0.50; confirm smaller coin
   rows are absent and direct requests containing them are rejected. Record a
   sale and an expense.
5. Cash and manual transfer confirmation, including the configured CLABE.
6. Recipe stock changes, fiado collection and salary payment methods.
7. Saving an interim count, requiring a note outside tolerance and verifying role-limited receipts/history/CSV.
8. Rejecting count updates/deletes and jornada closure with UNPAID accounts, then resolving accounts and saving a closing count.
9. Collection time, receiving jornada and operator attribution, with debts excluded from direct sales to avoid duplicate receipts.
10. Count as ADMIN, SUPERVISOR and delegated STAFF on mobile and desktop; check
    that STAFF receipts omit expected cash and differences.
11. Deliver cash to another active Service or Supervisor with their six-digit
    PIN. Check outgoing difference attribution, accepted cash for the next
    custodian, and no session switch. Verify the owner retains shift-control
    permissions but does not appear as a PIN recipient.

Confirm the migrations reached the intended database. Use deployment credentials,
not demo or browser-test accounts. The limits documented in
[Business rules](business-rules.md) also apply in production.

The [cash and POS checks](testing.md#cash-lifecycle-and-pos-review-2026-11-26)
cover confirmed debt amounts, live cash-count history, recount permissions and
CLABE visibility with eleven ordinary blocking browser cases. A three-terminal
case also exercises live debt confirmation updates. Resolve regression failures
before publishing a stable release. Test counts and recorded local checks do
not certify a deployment.

## Repository mirroring

[mirror-private.yml](../.github/workflows/mirror-private.yml) copies public
`main` to a private repository on pushes to `main` or manual runs. Configure
`PRIVATE_MIRROR_REPO` as `owner/repo` and `PRIVATE_MIRROR_TOKEN` in GitHub Actions
secrets. The workflow skips mirroring when either value is missing. It does not
run checks, build the application or deploy it.

## CI build boundary

The repository checks workflow runs checks only in `lm-vicente-j/comal-core`
for pull requests targeting `main`, pushes to `main`, and manual runs from
`main`. Its jobs are skipped in the private mirror. It builds against its own
disposable PostgreSQL service, with no deployment secrets. It validates fresh migrations and Next.js
compilation; it does not publish the application or deploy. The `CI / Integration`
job runs pure, integration, property, fuzz and server-adversarial suites. E2E
runs separately with its own database. Both test jobs upload reports and failure
evidence from `ci_results/`, retained for seven days; ordinary failures block
their job. Intensive generated profiles and benchmarks are opt-in. See
[CI checks](testing.md#continuous-integration). Mirroring remains independent of
check results.
