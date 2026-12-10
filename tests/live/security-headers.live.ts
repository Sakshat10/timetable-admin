// LIVE check of the security headers a production server really sends. Not part of `npm test` (it needs a build): run `npm run build && npm run test:live`.
//
// It starts `next start` against a local mock backend and proves, on real responses (prerendered shells, partial-prerender pages, redirects, 404s, the API proxy and
// Next's own assets), that:
//   1. every response carries the four headers, once, with the exact values from src/lib/security/headers.ts;
//   2. the Content-Security-Policy fits the markup the server really sends: every script, stylesheet, image, font and link in the HTML is same-origin, so nothing the
//      page references is blocked by 'self';
//   3. the session check and the API proxy behave exactly as before (redirect without a cookie; the proxy still reaches the backend and returns its answer).
// (That a browser really hydrates the page under this policy is checked in a browser; this file proves everything a server-side check can.)

import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { join } from "node:path"
import { after, before, describe, it } from "node:test"
import { buildContentSecurityPolicy, securityHeaders } from "../../src/lib/security/headers.ts"
import { OWNER_TOKEN, ownerAuthResponder, startMockBackend, type MockBackend } from "../helpers/mock-backend.ts"

const ROOT = join(import.meta.dirname, "..", "..")
const PORT = 3098
const ORIGIN = `http://localhost:${PORT}`
const COOKIE = "__Host-owner_session" // `next start` runs in production, which uses the host-only cookie name

let backend: MockBackend
let server: ChildProcess
let serverLog = ""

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
  backend = await startMockBackend(ownerAuthResponder(COOKIE, ORIGIN))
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

const SIGNED_IN = { Cookie: `${COOKIE}=${OWNER_TOKEN}` }
const EXPECTED = securityHeaders()

function assertSecurityHeaders(response: Response, where: string) {
  // `fetch` joins a header sent twice with ", ", so a doubled header would not equal the single expected value
  for (const { key, value } of EXPECTED) assert.equal(response.headers.get(key), value, `${where}: ${key}`)
  assert.ok(!/unsafe-eval/.test(response.headers.get("content-security-policy") ?? ""), `${where}: eval allowed in production`)
}

describe("every kind of response carries the security headers", () => {
  const cases: { name: string; path: string; headers?: Record<string, string>; status: number }[] = [
    { name: "the login page (a fully prerendered page)", path: "/login", status: 200 },
    { name: "a dashboard page (partial prerender, signed in)", path: "/overview", headers: SIGNED_IN, status: 200 },
    { name: "the audit logs page (signed in)", path: "/audit-logs", headers: SIGNED_IN, status: 200 },
    { name: "the change-password page (signed in)", path: "/change-password", headers: SIGNED_IN, status: 200 },
    { name: "a redirect to /login (no session cookie)", path: "/overview", status: 307 },
    { name: "a page that does not exist", path: "/no-such-page", headers: SIGNED_IN, status: 404 },
    { name: "the API proxy, answered by the backend", path: "/api/platform/auth/me", headers: SIGNED_IN, status: 200 },
    { name: "the API proxy, answering 401", path: "/api/platform/auth/me", status: 401 },
  ]
  for (const c of cases) {
    it(`${c.name}: ${c.path} -> ${c.status}`, async () => {
      const response = await fetch(`${ORIGIN}${c.path}`, { headers: c.headers, redirect: "manual" })
      assert.equal(response.status, c.status)
      assertSecurityHeaders(response, c.path)
      await response.arrayBuffer()
    })
  }

  it("a static asset from /_next/static carries them too", async () => {
    const html = await (await fetch(`${ORIGIN}/login`)).text()
    const asset = /<script src="(\/_next\/static\/[^"]+\.js)"/.exec(html)?.[1]
    assert.ok(asset, "no script chunk found in /login")
    const response = await fetch(`${ORIGIN}${asset}`)
    assert.equal(response.status, 200)
    assertSecurityHeaders(response, asset)
    await response.arrayBuffer()
  })

  it("the policy on the wire is exactly the production policy from the source", async () => {
    const response = await fetch(`${ORIGIN}/login`)
    assert.equal(response.headers.get("content-security-policy"), buildContentSecurityPolicy())
    await response.arrayBuffer()
  })
})

describe("the policy fits the markup the server sends", () => {
  const pages = [
    { path: "/login", headers: undefined },
    { path: "/overview", headers: SIGNED_IN },
    { path: "/audit-logs", headers: SIGNED_IN },
    { path: "/change-password", headers: SIGNED_IN },
  ]
  for (const page of pages) {
    it(`${page.path}: every script, stylesheet, image, font and link points at this origin (nothing for 'self' to block); no nonce is relied on`, async () => {
      const response = await fetch(`${ORIGIN}${page.path}`, { headers: page.headers })
      // Inline <script> BODIES carry the RSC flight data (strings like "$" and "$!" that only look like attributes); the tags' own attributes are still scanned.
      const html = (await response.text()).replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/g, "$1</script>")
      assert.equal(response.status, 200)
      const refs = [...html.matchAll(/\b(?:src|href|action|poster|data|srcset)="([^"]*)"/g)].map((m) => m[1]!)
      assert.ok(refs.length > 0)
      for (const ref of refs) {
        for (const url of ref.split(",").map((part) => part.trim().split(/\s+/)[0]!)) {
          if (url === "" || url.startsWith("#") || url.startsWith("data:") || url.startsWith("blob:")) continue
          assert.ok(url.startsWith("/") && !url.startsWith("//"), `${page.path} references a foreign or protocol-relative URL: ${url}`)
        }
      }
      assert.ok(!/<(iframe|embed|object|base)\b/i.test(html), `${page.path} contains an element the policy forbids`)
      // scripts: external ones are same-origin (checked above), inline ones are allowed by 'unsafe-inline'; a nonce is neither needed nor expected
      assert.ok(!/\snonce="/.test(html), `${page.path} carries a nonce although the policy has none`)
    })
  }
})

describe("the session check and the API proxy behave as before", () => {
  it("no cookie: a redirect to /login before anything renders", async () => {
    const response = await fetch(`${ORIGIN}/schools`, { redirect: "manual" })
    assert.equal(response.status, 307)
    assert.match(response.headers.get("location") ?? "", /\/login$/)
  })

  it("the proxy forwards the owner cookie to the backend and returns its answer unchanged", async () => {
    backend.requests.length = 0
    const response = await fetch(`${ORIGIN}/api/platform/auth/me`, { headers: SIGNED_IN })
    assert.equal(response.status, 200)
    const body = (await response.json()) as { data: { email: string } }
    assert.equal(body.data.email, "owner@example.com")
    assert.equal(backend.requests.length, 1)
    assert.ok(String(backend.requests[0]!.headers.cookie).includes(`${COOKIE}=${OWNER_TOKEN}`))
  })

  it("login through the proxy still sets the session cookie, and the browser's Origin is checked before the backend sees the request", async () => {
    const wrongOrigin = await fetch(`${ORIGIN}/api/platform/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: JSON.stringify({ email: "owner@example.com", password: "Correct-Horse-1" }),
    })
    assert.equal(wrongOrigin.status, 403)
    const ok = await fetch(`${ORIGIN}/api/platform/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ email: "owner@example.com", password: "Correct-Horse-1" }),
    })
    assert.equal(ok.status, 200)
    assert.match(ok.headers.get("set-cookie") ?? "", new RegExp(`^${COOKIE}=`))
    assertSecurityHeaders(ok, "login response")
  })
})
