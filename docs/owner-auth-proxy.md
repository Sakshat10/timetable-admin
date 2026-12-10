# Owner authentication and the same-origin API proxy

The browser never talks to the backend. It talks to this portal's own `/api/platform/*`; a Next.js Route Handler
(`src/app/api/platform/[...path]/route.ts` -> `src/lib/platform-proxy/handler.ts`) forwards to the backend's `/api/platform/*`.

Why: the owner session is an HttpOnly, SameSite=Strict cookie (a host-only `__Host-` cookie in production) and the backend refuses
state-changing owner requests whose `Origin` is not its `PLATFORM_ADMIN_URL`. Browser JavaScript on another origin can satisfy neither;
a same-origin proxy can, and the session token never becomes readable by page scripts.

## Configuration (server-only, no defaults)

| Variable | Meaning |
|---|---|
| `PLATFORM_API_URL` | Backend origin, e.g. `http://localhost:4000`. Fixed by the operator. https required outside local development. |
| `PLATFORM_ADMIN_URL` | This portal's public origin, e.g. `http://localhost:3001`. **Must equal the backend's `PLATFORM_ADMIN_URL`, character for character.** |
| `PLATFORM_CLIENT_IP_HEADER`, `PLATFORM_TRUSTED_PROXY_HOPS` | Optional, see "Client address" below. |

Missing or malformed values: the proxy answers `503 PROXY_NOT_CONFIGURED` and the dashboard shows "The platform API is not reachable".
Never prefix any of these with `NEXT_PUBLIC_`.

**Ports.** `npm run dev` and `npm start` serve on **3001**, the backend's own development default for `PLATFORM_ADMIN_URL`. The backend
listens on 4000 (`PORT`). Local values: `PLATFORM_API_URL=http://localhost:4000`, `PLATFORM_ADMIN_URL=http://localhost:3001`.

**Environment class.** The cookie name depends on `NODE_ENV` and the backend uses the same rule: `development` / `test` -> `owner_session`
(SameSite=Lax, not Secure); anything else -> `__Host-owner_session` (Secure, SameSite=Strict, Path=/, no Domain). Run the portal and the
backend in the same class. Note `next dev` is `development` but `next start` is `production`: a production-mode portal against a
development-mode backend will not see the session.

## What the proxy does and refuses

- Reachable: `GET|POST|PUT|PATCH|DELETE /api/platform/<segments>`. Segments must match `[A-Za-z0-9][A-Za-z0-9_-]{0,99}` (so no `.`/`..`,
  no `%`, no slashes, no backslashes), at most 8; they must agree with the URL actually requested. Anything else: `404 PROXY_PATH_NOT_ALLOWED`.
- Upstream origin is the configured one only; the resulting URL is re-checked to stay on it under `/api/platform/`. Backend redirects are not followed (`502`).
- Request headers are rebuilt from scratch: `Accept`, `Content-Type: application/json` (only with a body; other types `415`; body limit 64 KiB `413`),
  the owner cookie (only), `Origin` (state-changing methods only), `X-Forwarded-For` (only if configured). Nothing else is copied from the browser.
- Response: backend status and body unchanged. Headers: `Content-Type`, `Retry-After`, `X-Result-Truncated`, the owner `Set-Cookie`, plus
  `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` always. Every other backend header is dropped.
- Deadline 15 s (`504`), backend unreachable `502`.
- Logging: variable names and failure class only; never a cookie, header, URL, credential or body.

## Cookies

The browser sends its cookies to the portal; the proxy picks out only `__Host-owner_session` (production) or `owner_session` (development/test),
and only if the value looks like a token. Of the backend's `Set-Cookie` lines it passes through, unchanged and one by one (so multiple headers survive),
only those that set that same cookie. Attributes are never rewritten. The token is never in a JSON body.

## CSRF / origin

For `POST|PUT|PATCH|DELETE` (including login) the proxy requires `Origin` to equal `PLATFORM_ADMIN_URL` exactly. Missing, `null` or different
=> `403 PROXY_ORIGIN_NOT_ALLOWED`; there is no Host/Referer fallback. If the browser sends `Sec-Fetch-Site` it must be `same-origin`; that header can only
tighten the check, never replace the `Origin` comparison. Only after this does the proxy present the configured `PLATFORM_ADMIN_URL` to the backend as `Origin`,
which is what lets the backend's own CSRF check pass. (Without the first check the second would be meaningless.)

## Client address and rate limiting (limitation)

The backend limits owner login per client address (10 failed attempts / 15 min) and, separately, per e-mail (progressive delay). Behind the proxy the
backend's TCP peer is this server, not the visitor.

**Rules the proxy follows**

1. A browser-supplied `X-Forwarded-For`, `X-Real-IP`, `Forwarded` or any other address header is **never copied** upstream.
2. The only address ever forwarded comes from the **one** header named by `PLATFORM_CLIENT_IP_HEADER`, which must be a header your hosting platform
   *overwrites* on every request. It must parse as a single valid IP (v4, v6, v4-mapped v6); anything else (list, hostname, port, junk, missing) is dropped.
3. What is sent upstream is exactly one entry in `X-Forwarded-For`.
4. Nothing is forwarded unless both this proxy is configured **and** the backend trusts this server (below). Either side alone has no effect.

**Default (nothing configured): no address is forwarded.** The backend then sees every sign-in as coming from the portal's own address, so the
per-address limit becomes one shared limit for all owners. What that does and does not allow (verified against the backend): once the shared limit is
exceeded, *wrong* passwords are answered `429` with `Retry-After`; a *correct* password still signs in; the per-e-mail progressive delay still applies
to each account. So an attacker can make everyone's typos cost a `429` for up to 15 minutes, but cannot lock an owner out of a correct password, and
the limit is **not per client**. This is the correct, honest behaviour when the host cannot give a trustworthy address.

**Which header, per platform** (from the platforms' documentation at time of writing; re-check when changing host)

| Where the portal runs | `PLATFORM_CLIENT_IP_HEADER` | Notes |
|---|---|---|
| Vercel | `x-vercel-forwarded-for` | Vercel overwrites `X-Forwarded-For` too (then `x-forwarded-for` + `PLATFORM_TRUSTED_PROXY_HOPS=1` also works), but `x-vercel-forwarded-for` is not appended to when another proxy sits in front. |
| Cloudflare in front | `cf-connecting-ip` | Cloudflare *appends* to `X-Forwarded-For`, so its leftmost entries are client-controlled: never use `x-forwarded-for` here. |
| Fly.io | `fly-client-ip` | The rightmost `X-Forwarded-For` entry is Fly's own address, not the visitor's. |
| nginx / Caddy / ALB you operate | `x-real-ip` (set it yourself: `proxy_set_header X-Real-IP $remote_addr;`, which replaces any inbound value) | Or `x-forwarded-for` + `PLATFORM_TRUSTED_PROXY_HOPS=<number of proxies you control>`; the proxy takes the n-th entry **from the right**. |
| Anything that does not overwrite a client-address header | leave unset | Document the limitation (above); do not guess. |

**Backend side (`TRUST_PROXY`, in the backend's environment).** Forwarding is only honoured if the backend trusts the *immediate peer* it sees:

- Set `TRUST_PROXY` to the **egress address or CIDR of this portal's server** (e.g. `TRUST_PROXY=10.0.4.12` or `10.0.4.0/28`). The backend then
  believes `X-Forwarded-For` from that peer and from nobody else.
- Do **not** use a hop count (`TRUST_PROXY=1`) while the backend is reachable by anything other than the portal: a direct caller would be
  treated as the trusted hop and could put any address in `X-Forwarded-For`, defeating per-address limiting. The backend already refuses `true`, `*` and `/0`.
- Do not trust a range you do not control (cloud provider-wide ranges, "all private addresses" on a shared network).
- **Serverless limitation:** on a platform where the portal's outbound address is shared or changes (typical for serverless functions), there is no
  stable address/CIDR to trust, so the backend must not trust it. Options: run the portal where it has a fixed egress address or a private
  link to the backend; use a platform feature that gives fixed egress addresses; or accept the default above. Do not widen `TRUST_PROXY` to make it work.

**Verified locally (production mode):** with a TLS terminator that overwrites `X-Real-IP`, `PLATFORM_CLIENT_IP_HEADER=x-real-ip`, backend
`TRUST_PROXY=127.0.0.1`: client A exhausted its own bucket (10 x `401`, then `429`) while client B's first attempt was `401`; every request from A carried
spoofed `X-Forwarded-For` / `X-Real-IP` values from the "browser", which neither escaped the bucket nor created new ones.

## Authentication flow

1. `/login` -> `POST /api/platform/auth/login {email, password}`. 401 is always shown as "Invalid email or password." (the backend does not distinguish
   unknown e-mail, wrong password and inactive owner, and neither does the UI); 400 field errors appear next to the field; 429 shows the wait from `Retry-After`;
   403 / network / 5xx have their own messages. Success sets the cookie (HttpOnly) and navigates to `/overview`.
2. Every dashboard request: `src/proxy.ts` redirects cookie-less requests to `/login` (optimistic, no backend call). The dashboard layout then calls the backend
   (`GET /api/platform/auth/me` with the cookie, `no-store`, per request) inside `<Suspense>`; 401 => redirect to `/login`; backend unreachable => an
   "API not reachable" screen (not a redirect). The backend authorises every API call itself regardless.
3. Browser calls (`src/lib/api/client.ts`) use `credentials: "same-origin"`. A 401 from an ordinary call performs a full-page navigation to `/login?expired=1`;
   403 is an error only, never a sign-out.
4. Sign-out -> `POST /api/platform/auth/logout`. Only when the backend confirms (or says the session was already gone) are client caches cleared and the browser
   sent to `/login` by a full page load. A failed request shows an error and keeps the user signed in.

There is no "remember me" (the backend session is a fixed 8 hours), no owner password reset and no owner password change in the backend, so none is offered.

## Deployment checklist

Final production values and **where each one lives**:

| Variable | Set on | Value | Required |
|---|---|---|---|
| `NODE_ENV` | portal host **and** backend | `production` (leave to the platform/`next start`; never `development`/`test` in production: it changes the cookie name and drops `Secure`) | yes |
| `PLATFORM_API_URL` | portal host only | `https://<backend host>` (https is enforced outside local development) | yes |
| `PLATFORM_ADMIN_URL` | portal host **and** backend | `https://<portal public host>`, identical string on both, no trailing slash/path | yes |
| `PLATFORM_CLIENT_IP_HEADER` | portal host only | per the platform table above | only to get per-client limiting |
| `PLATFORM_TRUSTED_PROXY_HOPS` | portal host only | only with `x-forwarded-for` | only with that header |
| `TRUST_PROXY` | backend only | portal's egress address/CIDR (never a hop count while the backend is directly reachable; never `true`/`*`) | only to get per-client limiting |

None of the portal variables may be `NEXT_PUBLIC_*` (they are read on the server only). Secrets (database URL, backend cookie/session settings) never
belong in the portal. The backend's `/api/platform/*` should not be exposed to browsers directly (CORS there allows only `PLATFORM_ADMIN_URL`; the proxy is
the supported path), and ideally should only accept connections from the portal's network.

## Verifying production behaviour locally

Production cookies (`__Host-`, `Secure`) are only stored by a browser over HTTPS, so verify with local TLS. Nothing here touches a hosted database.

1. Disposable database only (here: `timetable_dashboard_e2e_test` via the backend's `e2e/dashboard/e2e.sh`), backend started with `NODE_ENV=production`,
   `PLATFORM_ADMIN_URL=https://localhost:3443`, `TRUST_PROXY=127.0.0.1`, on a non-default port.
2. `openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout key.pem -out cert.pem`
3. Portal: `npm run build`, then `next start -p 3001` with `NODE_ENV=production`, `PLATFORM_API_URL=<backend>`, `PLATFORM_ADMIN_URL=https://localhost:3443`,
   `PLATFORM_CLIENT_IP_HEADER=x-real-ip`.
4. A ~15-line Node `https` server on 3443 using that key pair that proxies to `127.0.0.1:3001`, deletes inbound `x-forwarded-for`/`x-real-ip`, and sets
   `x-real-ip` itself (this plays the hosting platform's edge). `curl --cacert cert.pem https://localhost:3443/...` then exercises the real path.
5. Check: login `Set-Cookie` is `__Host-owner_session=<64 hex>; Max-Age=28800; Path=/; HttpOnly; Secure; SameSite=Strict` with no `Domain`; the token is absent from
   the login JSON, the HTML, built client JS and every log; `/api/platform/auth/me` restores the session; logout clears with the same attributes and `Max-Age=0`;
   the revoked token gets `401` on the API and a redirect to `/login` on pages; the development cookie name is ignored; a wrong or missing `Origin` on
   logout is `403` and does not end the session; spoofed `X-Forwarded-For`/`X-Real-IP` from the "browser" does not move a client to another rate-limit bucket.

Note for scripting this on macOS: the system `bash` is 3.2 and mis-parses `\"` inside `"$(...)"`; build JSON bodies in a variable first.

## Tests

`npm test` (Node's built-in runner, local mock backend, no network beyond 127.0.0.1), `npm run typecheck`, `npm run lint`, `npm run build`.

## Phase 4B: real school data behind the owner session

The Schools list, Create School and School details pages read and write real data through this same proxy (`/api/platform/schools…`); the browser never talks to the backend directly.

- **Gate before data.** Each of the three pages renders inside `<OwnerGate>` (`src/components/auth/owner-gate.tsx`), a server component that asks the backend `/api/platform/auth/me` about the cookie before emitting any children. A missing, expired or revoked session redirects to `/login` and no page content is streamed. The layout alone is not enough: with Cache Components the layout and page render in parallel, so the page must gate itself. Cookie presence is never treated as proof.
- **No server-side data fetching for schools.** Pages ship only the shell; the school data is fetched by client components with React Query through the proxy, so it is never part of an unauthenticated streamed payload.
- **Owner data is not kept.** `staleTime` is 0, the cache is cleared on sign-out (`queryClient.clear()` plus a full page load) and on any 401 (full-page redirect to `/login`). Responses carry `Cache-Control: no-store`.
- **Temporary passwords.** `POST /api/platform/schools` is a plain async call, deliberately not a query or mutation, so the one-time `temporaryPassword` never enters a cache. It is held in component state only, masked by default, never logged, never written to storage or the URL, and gone after navigation or reload. A reload does not re-submit.
- **Live check.** `npm run test:live` (needs `npm run build`) starts the built portal against a local mock backend and asserts that no school data, UUID or password appears in any response without a valid session.

## Security headers

Every response (pages, prerendered shells, redirects, 404s, `/api/platform/*` and Next's assets) carries four headers, set in `next.config.ts` from `src/lib/security/headers.ts`:

| Header | Value |
|---|---|
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` (`next dev` adds `'unsafe-eval'` to `script-src`; production never does) |

Everything the portal loads is same-origin (its own bundles, `next/font` files self-hosted at build time, inline SVG, and `fetch` to its own `/api/platform/*`), so no directive names another origin and there is no wildcard.

**Why not a per-request nonce (Next.js's strict form).** This app uses Cache Components, which prerenders each page's shell, inline scripts included, at build time, before any request or nonce exists. Measured on this app's production build with a nonce policy: `/login` had 0 of 28 `<script>` tags nonced and a dashboard page 7 of 22, so a strict `script-src` blocks the rest and the page never hydrates. Next.js documents the same incompatibility ("Partial Prerendering is incompatible with nonce-based CSP"). The alternatives are dropping Cache Components or the experimental SRI mode; neither was adopted.

**What that costs.** `script-src 'unsafe-inline'` means an inline `<script>` that an attacker somehow injects into a page would run. Everything else is still enforced: no script, style, image, font, frame, form post or `fetch` to another origin; no `eval` in production; no plugins; no `<base>`; no framing at all. The portal renders data through React (escaped), puts no API HTML into a page and keeps the session in an `HttpOnly` cookie. `style-src 'unsafe-inline'` is needed for the charts' colour `<style>` (`src/components/ui/chart.tsx`, the only `dangerouslySetInnerHTML` in the app, enforced by a test). If Cache Components is ever dropped for these pages, switch to the nonce form in the Next.js CSP guide.

Not set: `Strict-Transport-Security` (the hosting platform serves https and owns that header) and `upgrade-insecure-requests` (it would break `next start` over `http://localhost`).

Checked by `tests/security-headers.test.ts` (policy, wiring, and that the source loads nothing the policy forbids) and `tests/live/security-headers.live.ts` (real responses, and that every URL in the served HTML is same-origin).

## Audit filters and the backend's contract

`GET /api/platform/audit-events` (backend: `src/modules/platform-audit/platform-audit.query.ts`, a strict Zod object, plus the route's schema in `platform-operations.routes.ts`) accepts, and the Audit Logs page offers, all of the following. Any other value is a 400 (an unknown query key too), so the portal drops it instead of sending it.

- **`action`: all 21 `PlatformAuditAction` values.** Schools and administrators: `SCHOOL_CREATED`, `SCHOOL_ADMIN_CREATED`, `TEMP_CREDENTIALS_ISSUED`, `SUBSCRIPTION_INITIALIZED`, `ADMIN_PASSWORD_CHANGED`, `SCHOOL_SUSPENDED`, `SCHOOL_REACTIVATED`, `SUBSCRIPTION_UPDATED`, `SUBSCRIPTION_EXTENDED`, `ADMIN_DEACTIVATED`, `ADMIN_REACTIVATED`, `ADMIN_PASSWORD_RESET`. The owner's own account: `OWNER_LOGIN_SUCCEEDED`, `OWNER_LOGIN_FAILED`, `OWNER_LOGOUT`, `OWNER_CREATED`, `OWNER_PASSWORD_CHANGED`, `OWNER_PASSWORD_RECOVERED`, `OWNER_DEACTIVATED`, `OWNER_REACTIVATED`, `OWNER_SESSIONS_REVOKED`.
- **`targetType`: five values.** `SCHOOL`, `ADMIN`, `SUBSCRIPTION`, `OWNER` and `OWNER_LOGIN`.
- **`actorType`**: `PLATFORM_OWNER`, `SCHOOL_ADMIN`, `SYSTEM`. **`actorId`, `schoolId`**: a UUID.
- **`targetId`: a UUID, or exactly 32 lowercase hexadecimal characters.** Uppercase hex, any other length and any other text are refused.
- `search` 1 to 100 characters (matches school name or code, so it never matches owner events, which have no school), `from` / `to` as `YYYY-MM-DD` or an ISO-8601 instant with a zone, `limit` 1 to 200 (default 50, the portal uses 25), `offset` 0 to 10,000,000.

**`OWNER` and `OWNER_LOGIN` are different targets.** The eight owner account events point at the owner (`targetType=OWNER`, `targetId` = the owner's UUID, actor = that owner or `SYSTEM` for the operator CLI). A FAILED sign-in (`OWNER_LOGIN_FAILED`) points at the attempted email, not at an owner, so it is `targetType=OWNER_LOGIN`, actor `SYSTEM` with no actor id, and its `targetId` is a 32-character keyed hash of that email (the email itself is never stored). So `targetType=OWNER` does not include failed sign-ins. To follow one attempted account's failures, filter `targetType=OWNER_LOGIN` and paste its hash into Target ID. The portal labels `OWNER_LOGIN` "Attempted owner sign-in".

The portal's lists are `AUDIT_ACTIONS`, `AUDIT_TARGET_TYPES` and `AUDIT_HASHED_TARGET_ID` in `src/lib/api/audit.ts`; the filters (`AUDIT_FILTERABLE_*`) offer all of them, and validation is in `src/lib/audit/list-query.ts`. An action or target type the backend adds later is still shown (humanised); it is not offered as a filter until it is added to those lists. `tests/helpers/ops-backend.ts` enforces the same contract for the portal's tests, and `tests/audit-filters.test.ts` pins it.

## Typechecking on an iCloud-synced folder

If the repository lives under iCloud Drive (Desktop or Documents), iCloud can leave conflict copies named `<name> 2.ts` inside the generated, git-ignored `.next/types/`. `tsconfig.json` includes `**/*.ts`, so those copies used to be typechecked and failed with duplicate-declaration errors. `tsconfig.json` now excludes the conflict-copy pattern (`**/* ?.ts`, `**/* ??.ts`, and the `.tsx` forms); the real generated files (`routes.d.ts`, `validator.ts`, …) are still included, which `layout.tsx` needs for `LayoutProps`. The copies themselves are harmless build output and can be deleted at any time. Keeping the repository outside iCloud avoids the whole class of problem.
