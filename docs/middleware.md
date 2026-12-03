# Request interception (proxy)

`npm start` and `npm run dev` use [`lib/http-server.mjs`](../lib/http-server.mjs)
to validate original headers before Next.js normalizes paths or handles protocol
upgrades. This guard rejects foreign hosts and ambiguous headers before a
redirect can occur. [`proxy.ts`](../proxy.ts) applies the same origin rules
inside Next.js 16, before Auth.js can replace the request URL.

The proxy includes `/api`. It excludes Next static/image assets, `icon.svg`, and
`favicon.ico`. Auth.js uses `/api/auth/[...nextauth]` for sessions, CSRF,
credentials callbacks, and signout.

In development, Next's HMR allowlist includes the hostname from a valid
`AUTH_URL`, including configured LAN IPs. HMR upgrades pass through the same
header guard and then Next's upgrade handler, rather than the page/action flow
below. Business writes and on-demand reads use HTTP Server Actions, RSC and an
authenticated debt-detail GET endpoint. Operational synchronization uses SSE at
`/api/events` (see [Realtime SSE architecture](realtime.md)); they do not use
WebSockets.

[`lib/canonical-origin.ts`](../lib/canonical-origin.ts) requires `AUTH_URL` and
checks `Host`, including its effective port. HTTPS proxies must overwrite
`Host`, `X-Forwarded-Host`, and `X-Forwarded-Proto` with matching values and block
direct access to the internal server. Multiple, conflicting, or foreign values
return 421 without a redirect. See [Deployment](deploy.md).

[`lib/deployment.ts`](../lib/deployment.ts) checks the runtime database, all
release migrations and checksums, secrets, and installation eligibility on each
request. It does not cache readiness across requests.

## Application startup and request flow

This diagram follows the Node.js entry point used by `npm run dev` and
`npm start`. The external reverse proxy terminates HTTPS and overwrites forwarding
headers; `proxy.ts` runs inside Next.js after the original-header guard.

```mermaid
flowchart TB
    subgraph CLIENT["Client"]
        BROWSER["Desktop or mobile browser<br/>UI, forms, HTTP actions and SSE listener"]
    end

    TLS["External reverse proxy<br/>HTTPS termination and canonical forwarding headers"]

    subgraph SERVER["Node.js application server"]
        START["npm run dev / npm start"] --> ENTRY["scripts/server.mjs<br/>Load environment; choose mode, host and port"]
        ENTRY --> BOOT["Create Node HTTP server<br/>Prepare Next.js and listen"]
        BOOT -. "Installs request handler" .-> INGRESS["lib/http-server.mjs<br/>Read original headers and detect duplicates"]
        INGRESS --> ORIGIN{"Canonical origin policy"}
        ORIGIN -->|421| MISDIRECTED["421 Misdirected Request<br/>No redirect"]
        ORIGIN -->|503| DIAGNOSTIC{"GET/HEAD /login<br/>or allowed asset path?"}
        DIAGNOSTIC -->|No| UNAVAILABLE["503 Service Unavailable"]
        DIAGNOSTIC -->|Yes| NEXT["Next.js<br/>Path normalization and routing"]
        ORIGIN -->|200| NORMALIZE["Normalize validated Host<br/>and X-Forwarded-Host"]
        NORMALIZE --> NEXT
        NEXT -->|"Normalization redirect"| RESPONSE["HTTP response"]
        NEXT --> MATCH{"Matches proxy.ts?"}
        MATCH -->|"Excluded asset"| ASSET["Static, image or icon handler"]
        MATCH -->|Yes| PROXY["proxy.ts<br/>Origin and deployment readiness<br/>Session and route ACL on protected routes"]
        PROXY -->|"Rejected: 421, 503 or redirect"| RESPONSE
        PROXY -->|Continue| TARGET{"Request target"}
        TARGET -->|"Page navigation"| PAGE["Server Components and layouts<br/>Login diagnostics or server authorization"]
        TARGET -->|"Server Action POST"| ACTION_HANDLER["Next.js Server Action handler<br/>CSRF check and payload decoding"]
        ACTION_HANDLER -->|"Rejected by framework"| RESPONSE
        ACTION_HANDLER --> ACTION["Server Action function<br/>Readiness and authorization where required<br/>Input and business validations"]
        TARGET -->|"/api/events"| EVENTS["Authenticated SSE endpoint<br/>Readiness, live authorization and topic stream"]
        TARGET -->|"GET /api/debts/:customerId"| DEBTS["Debt confirmation recovery read<br/>Readiness, live authorization and uncached JSON"]
        TARGET -->|"/api/auth/*"| AUTH["Auth.js catch-all handlers<br/>Readiness before Auth.js<br/>CSRF, credentials and sessions"]
        PROXY -. "Readiness and session data" .-> PRISMA["Prisma and pg adapter"]
        PAGE -. "Server-side data access" .-> PRISMA
        ACTION -. "Validated reads and writes" .-> PRISMA
        EVENTS -. "Session and permission check" .-> PRISMA
        DEBTS -. "Authorized current-account read" .-> PRISMA
        AUTH -. "Authentication data" .-> PRISMA
        PAGE --> RESPONSE
        ACTION --> RESPONSE
        EVENTS --> RESPONSE
        DEBTS --> RESPONSE
        AUTH --> RESPONSE
        ASSET --> RESPONSE
        MISDIRECTED --> RESPONSE
        UNAVAILABLE --> RESPONSE
    end

    DATABASE[("PostgreSQL")]
    BROWSER -->|HTTPS| TLS
    TLS -->|"HTTP with canonical headers"| INGRESS
    BROWSER -->|"Local or development HTTP"| INGRESS
    PRISMA <--> DATABASE
    RESPONSE -->|"HTML, RSC data, JSON, SSE or redirect"| BROWSER
```

Startup runs once per process; navigation, HTTP Server Actions and SSE
connections reuse the listening server. Dotted edges show initialization or
data dependencies.
The browser sends requests to this entry point, while
database access stays on the server. Passing `proxy.ts` does not replace the
readiness, authorization and input checks required by individual handlers.

The early 503 branch covers invalid origin/trust configuration. Once a request
reaches Next.js, deployment checks also cover database availability, migrations,
secrets and the installation marker. `/login` renders pending checks before
calling Auth.js. Managed platforms that own the server entry point require the
edge policy described in [Deployment](deploy.md#canonical-domain-dns-and-tls).

| Request | Result |
| --- | --- |
| GET/HEAD `/login` with incomplete configuration | Sanitized diagnostics before Auth.js runs |
| Known canonical origin with incompatible Host/protocol headers | 421, no redirect, even when host trust is misconfigured |
| Other operation with critical configuration incomplete | 503, no-store |
| Eligible fresh installation at `/login` | Only the first-owner form |
| Authentication/operations before owner setup | Unavailable; ordinary page GET redirects to canonical `/login` |
| Initialized guest at `/login` | Owner/fixed/mobile login |
| Initialized authenticated user at `/login` | Redirect to `/pos` after readiness and session checks |
| Guest on a protected page | Redirect to canonical `/login` |
| Authenticated user denied by route ACL | Redirect to canonical `/pos` |

Intercepted responses use `Cache-Control: no-store`. The proxy adds HSTS only for
a valid HTTPS canonical origin. Session and terminal cookie security follows
that protocol.

Auth.js is constructed after validation. Its trust setting relies on the
original-header check. After validating headers, the server and proxy normalize
`Host` and `X-Forwarded-Host` to the canonical host for Next's Server Action CSRF
check. They retain `Origin` unchanged. Redirect targets must be relative or
match the canonical origin, including its protocol.

The JWT callback reloads the user's active status, role, credential version, and
terminal authorization. Sessions retain their eight-hour absolute lifetime.
The auth wrapper, Credentials authorize function, owner-setup actions, terminal
link actions, and current-authorization loader also enforce readiness. An
existing session cannot authorize operations during configuration failure.

## Routes and Server Actions

`ROUTE_PERMISSIONS` uses the first matching complete path prefix. Unmatched
authenticated paths are allowed. Navigation uses the same rules; actions
authorize their calls independently.

The matcher checks paths, not whether a request calls a Server Action.
An action POST may pass through the proxy. Each action still needs its own
session/role check, input validation and business rules.
See [Action reference](actions.md).

`GET /api/debts/:customerId` checks deployment readiness and live session/terminal
authorization before reading active debts. It returns uncached JSON for initial
and recovery reads of payment confirmations. The endpoint validates the customer
ID and delegates to `getCustomerDebtAccounts`; collection still uses the
permission-checked Server Action.

For `/admin/jornada`, the page accepts any of `jornada.open`, `jornada.close`,
`jornada.reconcile` or `jornada.viewCash`. Each action checks its own capability;
being allowed to enter the page does not authorize every count operation or
expose the cash summary. The count parser also enforces the 50-cent minimum
denomination after authorization. The proxy does not validate count payloads.
Handover delivery additionally checks current cash custody; its recipient must
be a distinct active STAFF or SUPERVISOR with a valid PIN. Neither page access
nor the owner's opening/closing authority makes ADMIN a PIN-eligible recipient.

When adding a route, check its intended ACL entry and navigation. Existing
`/admin/...` pages require the capability assigned to each page; owner access
controls require `settings.manage`. Keep authorization in server actions and
queries as well as page guards. Retain `proxy.ts` as the interception entry
point; page visibility does not replace server-side checks.
