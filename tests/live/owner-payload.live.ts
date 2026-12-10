// LIVE check of what the production server actually sends. Not part of `npm test` (it needs a build): run `npm run build && npm run test:live`.
//
// It starts `next start` against a local mock backend that holds recognisable "sentinel" records (schools, administrators, audit events, analytics and health
// values), then asks for EVERY dashboard page the way a browser does
// (HTML and the RSC flight payload) with no cookie, with a revoked cookie and with a valid cookie, and proves:
//   1. a school record (name, code, UUID, administrator e-mail) is NEVER in any response, even for a valid owner: school data reaches the browser only through the
//      same-origin API after hydration, never in the streamed server payload;
//   2. the server itself NEVER asks the backend for school data while rendering (it asks only GET /api/platform/auth/me);
//   3. for a missing or revoked session the page content is not emitted at all (not even its headings or controls), only a redirect to /login.

import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { join } from "node:path"
import { after, before, describe, it } from "node:test"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "../helpers/mock-backend.ts"
import { healthyHealth, opsResponder, type MockAuditEvent } from "../helpers/ops-backend.ts"
import { school, uuid, type MockSchool } from "../helpers/schools-backend.ts"

const ROOT = join(import.meta.dirname, "..", "..")
const PORT = 3099
const ORIGIN = `http://localhost:${PORT}`
const COOKIE = "__Host-owner_session" // `next start` runs in production, which uses the host-only cookie name
const REVOKED = "f".repeat(64)

let backend: MockBackend
let server: ChildProcess
let serverLog = ""
const schools: MockSchool[] = [school(1), school(2)]
const audit: MockAuditEvent[] = [
  {
    id: uuid(7001),
    action: "SUBSCRIPTION_UPDATED",
    actorType: "PLATFORM_OWNER",
    actorId: uuid(9),
    targetType: "SUBSCRIPTION",
    targetId: uuid(2),
    schoolId: uuid(2),
    metadata: { note: "AUDIT-METADATA-SENTINEL" },
    createdAt: "2026-12-05T10:00:00.000Z",
  },
]
const health = healthyHealth()

// School 1 is the one whose details page is requested, so ITS UUID is legitimately in that page (it is in the URL the owner typed). Everything else about it, and
// everything about school 2 (name, code, UUID, administrator e-mail), must never appear.
// Audit, analytics and health values are sentinels too: they must reach the browser only through the same-origin API, never in a server payload.
const SENTINELS = [
  ...schools.flatMap((s) => [s.name, s.code, ...(s.id === uuid(1) ? [] : [s.id]), ...s.admins.map((a) => a.email)]),
  "AUDIT-METADATA-SENTINEL",
  health.components.backend.detail,
  health.components.database.detail,
  health.components.solver.detail,
  health.checkedAt,
]
/** Text that only the gated page content can contain (headings, controls). */
const PAGE_MARKERS: Record<string, string> = {
  "/schools": "Every school on the platform",
  "/schools/new": "Set up a new school",
  [`/schools/${uuid(1)}`]: "All schools",
  "/overview": "A snapshot of the platform",
  "/subscriptions": "The plan and access period of every school",
  "/analytics": "School and subscription counts from the platform",
  "/audit-logs": "A record of the actions taken on schools",
  "/system-health": "Whether the platform API, its database",
  "/settings": "Your owner profile",
}

async function waitUntilReady(): Promise<void> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${ORIGIN}/login`, { redirect: "manual" })).status === 200) return
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`next start did not become ready:\n${serverLog.slice(-2000)}`)
}

before(async () => {
  backend = await startMockBackend(opsResponder({ cookie: COOKIE, adminOrigin: ORIGIN, schools, audit, health, sessions: new Map() }))
  server = spawn(process.execPath, [join(ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(PORT)], {
    cwd: ROOT,
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_ENV: "production", PLATFORM_API_URL: backend.origin, PLATFORM_ADMIN_URL: ORIGIN },
    stdio: ["ignore", "pipe", "pipe"],
  })
  server.stdout?.on("data", (chunk: Buffer) => (serverLog += chunk.toString()))
  server.stderr?.on("data", (chunk: Buffer) => (serverLog += chunk.toString()))
  await waitUntilReady()
})

after(async () => {
  server?.kill("SIGTERM")
  await backend?.close()
})

interface Fetched {
  status: number
  location: string | null
  body: string
}

async function get(path: string, cookie: string | null, rsc: boolean): Promise<Fetched> {
  const headers: Record<string, string> = {}
  if (cookie !== null) headers.Cookie = `${COOKIE}=${cookie}`
  if (rsc) headers.RSC = "1"
  // Next requires the _rsc cache-busting parameter on a flight request; without it it answers with a redirect to add it.
  const response = await fetch(`${ORIGIN}${path}${rsc ? "?_rsc" : ""}`, { headers, redirect: "manual" })
  return { status: response.status, location: response.headers.get("location"), body: await response.text() }
}

const schoolRoutesRequestedByServer = () => backend.requests.filter((r) => r.url.startsWith("/api/platform/") && !r.url.startsWith("/api/platform/auth/me"))
const notSentinelData = (body: string, where: string) => {
  for (const sentinel of SENTINELS) assert.ok(!body.includes(sentinel), `${where} contains school data (${sentinel})`)
}

describe("what the server sends for every dashboard page", () => {
  for (const path of Object.keys(PAGE_MARKERS)) {
    for (const rsc of [false, true]) {
      const kind = rsc ? "RSC payload" : "HTML"

      it(`${path} (${kind}): no cookie -> redirect to /login, nothing of the page`, async () => {
        backend.requests.length = 0
        const result = await get(path, null, rsc)
        assert.ok([307, 308, 302].includes(result.status), `status ${result.status}`)
        assert.match(result.location ?? "", /\/login$/)
        assert.ok(!result.body.includes(PAGE_MARKERS[path]!))
        notSentinelData(result.body, path)
        assert.equal(backend.requests.length, 0, "the proxy redirects before anything is rendered or asked of the backend")
      })

      it(`${path} (${kind}): a revoked cookie -> no page content, no school data, and no school request by the server`, async () => {
        backend.requests.length = 0
        const result = await get(path, REVOKED, rsc)
        assert.ok(!result.body.includes(PAGE_MARKERS[path]!), `${path} content was emitted for a revoked session`)
        notSentinelData(result.body, path)
        // either a real redirect, or the stream carries the redirect marker to /login
        assert.ok((result.location ?? "").endsWith("/login") || /NEXT_REDIRECT|\/login/.test(result.body), "no redirect to /login")
        assert.deepEqual(
          backend.requests.map((r) => r.url),
          ["/api/platform/auth/me"],
          "the server asked the backend only who the owner is"
        )
        assert.deepEqual(schoolRoutesRequestedByServer(), [])
      })

      it(`${path} (${kind}): a valid owner gets the page, but still no school data in the payload, and the server asks only for the session`, async () => {
        backend.requests.length = 0
        const result = await get(path, OWNER_TOKEN, rsc)
        assert.equal(result.status, 200)
        if (!rsc) assert.ok(result.body.includes(PAGE_MARKERS[path]!), `${path} did not render for a valid owner`)
        notSentinelData(result.body, path)
        assert.deepEqual(schoolRoutesRequestedByServer(), [], "the server must not fetch school data")
        assert.ok(backend.requests.every((r) => r.url === "/api/platform/auth/me"))
      })
    }
  }

  it("a malformed school id is a 404 page made without asking the backend for any school", async () => {
    backend.requests.length = 0
    const result = await get("/schools/not-a-uuid", OWNER_TOKEN, false)
    notSentinelData(result.body, "/schools/not-a-uuid")
    assert.deepEqual(schoolRoutesRequestedByServer(), [])
    assert.match(result.body, /School not found|could not be found|404/i)
  })

  it("the same-origin API does serve school data to the owner (so the pages have a way to load it), and refuses it without a session", async () => {
    const asOwner = await fetch(`${ORIGIN}/api/platform/schools?limit=20`, { headers: { Cookie: `${COOKIE}=${OWNER_TOKEN}` } })
    assert.equal(asOwner.status, 200)
    assert.equal(asOwner.headers.get("cache-control"), "no-store")
    assert.ok((await asOwner.text()).includes(schools[0]!.name))
    for (const cookie of [null, REVOKED]) {
      const refused = await fetch(`${ORIGIN}/api/platform/schools?limit=20`, { headers: cookie ? { Cookie: `${COOKIE}=${cookie}` } : {} })
      assert.equal(refused.status, 401)
      notSentinelData(await refused.text(), "401 body")
    }
  })

  it("every same-origin owner API answers 401 without a session (and carries no data), and 200 with no-store for the owner", async () => {
    const paths = ["/api/platform/analytics?months=12", "/api/platform/audit-events?limit=25", "/api/platform/health", `/api/platform/schools/${uuid(1)}/subscription`, `/api/platform/schools/${uuid(1)}/admins`]
    for (const path of paths) {
      for (const cookie of [null, REVOKED]) {
        const refused = await fetch(`${ORIGIN}${path}`, { headers: cookie ? { Cookie: `${COOKIE}=${cookie}` } : {} })
        assert.equal(refused.status, 401, path)
        notSentinelData(await refused.text(), path)
      }
      const allowed = await fetch(`${ORIGIN}${path}`, { headers: { Cookie: `${COOKIE}=${OWNER_TOKEN}` } })
      assert.equal(allowed.status, 200, path)
      assert.equal(allowed.headers.get("cache-control"), "no-store", path)
    }
  })

  it("the server log never contains a cookie value", () => {
    assert.ok(!serverLog.includes(OWNER_TOKEN))
    assert.ok(!serverLog.includes(REVOKED))
  })
})
