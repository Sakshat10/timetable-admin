import assert from "node:assert/strict"
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test"
import { handlePlatformProxy, isAllowedBrowserOrigin, resolveUpstreamPath } from "../src/lib/platform-proxy/handler.ts"
import { OWNER_TOKEN, ownerAuthResponder, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"

const PORTAL = "http://localhost:3001"
let backend: MockBackend
const baseEnv = (): Record<string, string | undefined> => ({ NODE_ENV: "test", PLATFORM_API_URL: backend.origin, PLATFORM_ADMIN_URL: PORTAL })

/** A request as a browser on the portal would make it. */
function browser(path: string, init: { method?: string; headers?: Record<string, string>; body?: string; origin?: string | null } = {}): Request {
  const headers = new Headers(init.headers)
  const method = init.method ?? "GET"
  const origin = init.origin === undefined ? (method === "GET" ? null : PORTAL) : init.origin
  if (origin !== null) headers.set("Origin", origin)
  if (init.body !== undefined && !headers.has("content-type")) headers.set("Content-Type", "application/json")
  return new Request(`${PORTAL}/api/platform/${path}`, { method, headers, body: init.body })
}

const call = (path: string, init?: Parameters<typeof browser>[1], env: Record<string, string | undefined> = baseEnv()) =>
  handlePlatformProxy(browser(path, init), path.split("?")[0]!.split("/"), { env })

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
beforeEach(() => {
  backend.requests.length = 0
  backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: { hello: "world" } } }))
})

describe("path validation and fixed upstream", () => {
  it("forwards a valid owner path to the configured backend only", async () => {
    const res = await call("schools")
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { success: true, message: "ok", data: { hello: "world" } })
    assert.equal(backend.requests.length, 1)
    assert.equal(backend.requests[0]!.url, "/api/platform/schools")
  })

  it("accepts UUID and nested segments", async () => {
    const id = "123e4567-e89b-42d3-a456-426614174000"
    await call(`schools/${id}/admins/${id}/reset-password`, { method: "POST", body: "{}" })
    assert.equal(backend.requests[0]!.url, `/api/platform/schools/${id}/admins/${id}/reset-password`)
  })

  const hostile: Array<[string, string[], string]> = [
    ["dot-dot segment", ["..", "..", "api", "admin", "login"], "schools/../../api/admin/login"],
    ["single dot", [".", "schools"], "./schools"],
    ["encoded dot-dot", ["..", "schools"], "%2e%2e/schools"],
    ["encoded slash", ["schools%2F..%2Fadmin"], "schools%2F..%2Fadmin"],
    ["encoded backslash", ["schools%5C..%5Cadmin"], "schools%5C..%5Cadmin"],
    ["raw backslash", ["schools\\admin"], "schools\\admin"],
    ["empty segment", ["schools", "", "x"], "schools//x"],
    ["no segments", [], ""],
    ["absolute URL", ["http:", "", "evil.example", "x"], "http://evil.example/x"],
    ["at-sign host trick", ["@evil.example"], "@evil.example"],
    ["NUL byte", ["schools%00"], "schools%00"],
    ["dotted segment", ["a.b"], "a.b"],
    ["too many segments", Array.from({ length: 9 }, () => "a"), Array.from({ length: 9 }, () => "a").join("/")],
  ]
  for (const [name, segments, raw] of hostile) {
    it(`rejects ${name} without contacting the backend`, async () => {
      const res = await handlePlatformProxy(new Request(`${PORTAL}/api/platform/${raw}`), segments, { env: baseEnv() })
      assert.equal(res.status, 404)
      assert.equal(((await res.json()) as { code: string }).code, "PROXY_PATH_NOT_ALLOWED")
      assert.equal(backend.requests.length, 0)
    })
  }

  it("refuses segments that disagree with the URL actually requested", () => {
    assert.equal(resolveUpstreamPath(`${PORTAL}/api/platform/schools`, ["admin"]), null)
    assert.equal(resolveUpstreamPath(`${PORTAL}/api/platform/schools`, ["schools"]), "/api/platform/schools")
    assert.equal(resolveUpstreamPath(`${PORTAL}/api/platform/schools/`, ["schools"]), "/api/platform/schools")
  })

  it("never leaves the namespace or the configured origin, whatever the Host of the request says", async () => {
    const req = new Request("http://evil.example/api/platform/schools", { headers: { Host: "evil.example" } })
    const res = await handlePlatformProxy(req, ["schools"], { env: baseEnv() })
    assert.equal(res.status, 200)
    assert.equal(backend.requests.length, 1) // the mock IS the configured origin: a different host could not have been reached
  })

  it("does not follow a redirect from the backend", async () => {
    backend.respond(() => ({ status: 302, headers: { Location: "http://evil.example/steal" } }))
    const res = await call("schools")
    assert.equal(res.status, 502)
    assert.equal(res.headers.get("location"), null)
    assert.equal(backend.requests.length, 1)
  })

  it("answers 405 to methods outside the allowed set", async () => {
    const res = await handlePlatformProxy(new Request(`${PORTAL}/api/platform/schools`, { method: "OPTIONS" }), ["schools"], { env: baseEnv() })
    assert.equal(res.status, 405)
    assert.match(res.headers.get("allow") ?? "", /GET/)
    assert.equal(backend.requests.length, 0)
  })
})

describe("method, query and body forwarding", () => {
  it("forwards the query string untouched", async () => {
    await call("schools?search=oak%20ridge&status=ACTIVE&limit=10&offset=20")
    assert.equal(backend.requests[0]!.url, "/api/platform/schools?search=oak%20ridge&status=ACTIVE&limit=10&offset=20")
  })

  for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
    it(`forwards ${method} with its JSON body byte for byte`, async () => {
      const body = JSON.stringify({ reason: "non-payment", unicode: "ü", nested: { a: [1, 2] } })
      await call("schools/x", { method, body })
      assert.equal(backend.requests[0]!.method, method)
      assert.equal(backend.requests[0]!.body, body)
      assert.equal(backend.requests[0]!.headers["content-type"], "application/json")
    })
  }

  it("rejects a non-JSON body (415) and an oversized body (413) before contacting the backend", async () => {
    const wrongType = await call("schools", { method: "POST", body: "a=b", headers: { "Content-Type": "application/x-www-form-urlencoded" } })
    assert.equal(wrongType.status, 415)
    const tooBig = await call("schools", { method: "POST", body: JSON.stringify({ x: "y".repeat(70 * 1024) }) })
    assert.equal(tooBig.status, 413)
    assert.equal(backend.requests.length, 0)
  })

  it("forwards no browser header except the ones it rebuilds", async () => {
    await call("schools", {
      headers: {
        Authorization: "Bearer stolen",
        "X-Forwarded-For": "6.6.6.6",
        "X-Forwarded-Host": "evil.example",
        "X-Real-IP": "6.6.6.6",
        Referer: "http://evil.example/",
        "X-Custom": "1",
        Cookie: `owner_session=${OWNER_TOKEN}; session_token=school-cookie; theme=dark`,
      },
    })
    const sent = backend.requests[0]!.headers
    assert.equal(sent.authorization, undefined)
    assert.equal(sent["x-forwarded-for"], undefined)
    assert.equal(sent["x-forwarded-host"], undefined)
    assert.equal(sent["x-real-ip"], undefined)
    assert.equal(sent.referer, undefined)
    assert.equal(sent["x-custom"], undefined)
    assert.equal(sent.origin, undefined) // GET: the backend does not check it
  })
})

describe("owner cookie handling", () => {
  it("forwards only the owner cookie (development/test name)", async () => {
    await call("auth/me", { headers: { Cookie: `theme=dark; owner_session=${OWNER_TOKEN}; session_token=school-cookie; __Host-owner_session=${"b".repeat(64)}` } })
    assert.equal(backend.requests[0]!.headers.cookie, `owner_session=${OWNER_TOKEN}`)
  })

  it("forwards only __Host-owner_session in production, and ignores the development name", async () => {
    const env = { ...baseEnv(), NODE_ENV: "production" }
    await call("auth/me", { headers: { Cookie: `owner_session=${"c".repeat(64)}; __Host-owner_session=${OWNER_TOKEN}` } }, env)
    assert.equal(backend.requests[0]!.headers.cookie, `__Host-owner_session=${OWNER_TOKEN}`)
    backend.requests.length = 0
    await call("auth/me", { headers: { Cookie: `owner_session=${"c".repeat(64)}` } }, env)
    assert.equal(backend.requests[0]!.headers.cookie, undefined)
  })

  it("sends no Cookie header at all when the owner cookie is absent or implausible", async () => {
    await call("auth/me", { headers: { Cookie: "session_token=school-cookie" } })
    await call("auth/me", { headers: { Cookie: "owner_session=short" } })
    await call("auth/me", { headers: { Cookie: "owner_session=aaaaaaaaaaaaaaaaaaaaaaaa; injected=1" } })
    assert.equal(backend.requests[0]!.headers.cookie, undefined)
    assert.equal(backend.requests[1]!.headers.cookie, undefined)
    assert.equal(backend.requests[2]!.headers.cookie, `owner_session=aaaaaaaaaaaaaaaaaaaaaaaa`)
  })

  it("passes every Set-Cookie header through separately and unchanged", async () => {
    const first = `owner_session=${OWNER_TOKEN}; Max-Age=28800; Path=/; HttpOnly; SameSite=Lax`
    const second = `owner_session=${"d".repeat(64)}; Max-Age=28800; Path=/; HttpOnly; SameSite=Lax`
    backend.respond(() => ({ status: 200, headers: { "Set-Cookie": [first, second] }, body: { success: true, message: "ok", data: null } }))
    const res = await call("auth/me")
    assert.deepEqual(res.headers.getSetCookie(), [first, second])
  })

  it("does not rewrite the production cookie's attributes", async () => {
    const prod = `__Host-owner_session=${OWNER_TOKEN}; Max-Age=28800; Path=/; HttpOnly; Secure; SameSite=Strict`
    backend.respond(() => ({ status: 200, headers: { "Set-Cookie": prod }, body: { success: true, message: "ok", data: null } }))
    const res = await call("auth/me", {}, { ...baseEnv(), NODE_ENV: "production", PLATFORM_ADMIN_URL: "http://localhost:3001" })
    assert.deepEqual(res.headers.getSetCookie(), [prod])
    assert.ok(!/Domain=/i.test(prod))
  })

  it("drops any Set-Cookie that is not the owner cookie", async () => {
    backend.respond(() => ({ status: 200, headers: { "Set-Cookie": ["session_token=evil; Path=/", "theme=x", `owner_session=${OWNER_TOKEN}; Path=/; HttpOnly`] }, body: { success: true, message: "ok", data: null } }))
    const res = await call("auth/me")
    assert.deepEqual(res.headers.getSetCookie(), [`owner_session=${OWNER_TOKEN}; Path=/; HttpOnly`])
  })
})

describe("origin validation (CSRF)", () => {
  const stateChanging = ["POST", "PATCH", "PUT", "DELETE"]
  for (const method of stateChanging) {
    it(`${method}: missing Origin is refused and never reaches the backend`, async () => {
      const res = await call("schools/x", { method, body: "{}", origin: null })
      assert.equal(res.status, 403)
      assert.equal(((await res.json()) as { code: string }).code, "PROXY_ORIGIN_NOT_ALLOWED")
      assert.equal(backend.requests.length, 0)
    })
    it(`${method}: wrong Origin is refused`, async () => {
      for (const origin of ["http://evil.example", "null", "http://localhost:3000", "https://localhost:3001", "http://localhost:3001.evil.example", "http://localhost:3001/"]) {
        const res = await call("schools/x", { method, body: "{}", origin })
        assert.equal(res.status, 403, origin)
      }
      assert.equal(backend.requests.length, 0)
    })
  }

  it("a correct Origin is accepted and the backend is shown exactly the configured origin", async () => {
    await call("schools/x", { method: "PATCH", body: "{}", origin: PORTAL })
    assert.equal(backend.requests[0]!.headers.origin, PORTAL)
  })

  it("the backend sees the CONFIGURED origin, never the browser's header", async () => {
    // Configured origin differs in spelling from nothing the browser could send: this pins that the value comes from configuration.
    const env = { ...baseEnv(), PLATFORM_ADMIN_URL: "http://localhost:3001/" }
    await call("schools/x", { method: "POST", body: "{}", origin: "http://localhost:3001" }, env)
    assert.equal(backend.requests[0]!.headers.origin, "http://localhost:3001")
  })

  it("Sec-Fetch-Site can only make the check stricter, never replace the Origin comparison", async () => {
    const cross = await call("schools/x", { method: "POST", body: "{}", headers: { "Sec-Fetch-Site": "cross-site" } })
    assert.equal(cross.status, 403)
    const sameSite = await call("schools/x", { method: "POST", body: "{}", headers: { "Sec-Fetch-Site": "same-site" } })
    assert.equal(sameSite.status, 403)
    // "same-origin" with NO Origin header is still refused: Fetch Metadata alone is never trusted.
    const noOrigin = await call("schools/x", { method: "POST", body: "{}", origin: null, headers: { "Sec-Fetch-Site": "same-origin" } })
    assert.equal(noOrigin.status, 403)
    const ok = await call("schools/x", { method: "POST", body: "{}", headers: { "Sec-Fetch-Site": "same-origin" } })
    assert.equal(ok.status, 200)
    assert.equal(backend.requests.length, 1)
  })

  it("safe methods: no Origin is fine, a foreign Origin or cross-site fetch is not", () => {
    assert.equal(isAllowedBrowserOrigin(new Headers(), "GET", PORTAL), true)
    assert.equal(isAllowedBrowserOrigin(new Headers({ Origin: PORTAL }), "GET", PORTAL), true)
    assert.equal(isAllowedBrowserOrigin(new Headers({ Origin: "http://evil.example" }), "GET", PORTAL), false)
    assert.equal(isAllowedBrowserOrigin(new Headers({ "Sec-Fetch-Site": "cross-site" }), "GET", PORTAL), false)
    assert.equal(isAllowedBrowserOrigin(new Headers({ "Sec-Fetch-Site": "none" }), "GET", PORTAL), true)
  })

  it("login (a state-changing, unauthenticated call) is held to the same rule", async () => {
    const res = await call("auth/login", { method: "POST", body: JSON.stringify({ email: "a@b.co", password: "x" }), origin: "http://evil.example" })
    assert.equal(res.status, 403)
    assert.equal(backend.requests.length, 0)
  })
})

describe("response handling", () => {
  it("preserves backend status and structured error bodies", async () => {
    const cases = [
      { status: 400, body: { success: false, message: "Validation failed", errors: { adminEmail: ["Invalid email format"] } } },
      { status: 401, body: { success: false, message: "Invalid or expired session" } },
      { status: 403, body: { success: false, message: "School is suspended", code: "SCHOOL_SUSPENDED" } },
      { status: 404, body: { success: false, message: "School not found" } },
      { status: 409, body: { success: false, message: "Duplicate", code: "SCHOOL_CODE_EXISTS" } },
      { status: 500, body: { success: false, message: "Internal server error" } },
    ]
    for (const c of cases) {
      backend.respond(() => ({ status: c.status, body: c.body }))
      const res = await call("schools")
      assert.equal(res.status, c.status)
      assert.deepEqual(await res.json(), c.body)
    }
  })

  it("forwards Retry-After on 429", async () => {
    backend.respond(() => ({ status: 429, headers: { "Retry-After": "540" }, body: { success: false, message: "Too many failed attempts" } }))
    const res = await call("auth/login", { method: "POST", body: JSON.stringify({ email: "a@b.co", password: "x" }) })
    assert.equal(res.status, 429)
    assert.equal(res.headers.get("retry-after"), "540")
  })

  it("adds Cache-Control: no-store to success, backend errors and its own errors", async () => {
    const ok = await call("schools")
    assert.equal(ok.headers.get("cache-control"), "no-store")
    backend.respond(() => ({ status: 401, headers: { "Cache-Control": "public, max-age=600" }, body: { success: false, message: "x" } }))
    const err = await call("schools")
    assert.equal(err.headers.get("cache-control"), "no-store")
    const own = await call("../x")
    assert.equal(own.headers.get("cache-control"), "no-store")
  })

  it("forwards Content-Type and only allowlisted headers", async () => {
    backend.respond(() => ({ status: 200, headers: { "X-Result-Truncated": "true", "X-Powered-By": "Express", Server: "x", "Access-Control-Allow-Origin": "*", "WWW-Authenticate": "Basic" }, body: { success: true, message: "ok", data: [] } }))
    const res = await call("schools")
    assert.match(res.headers.get("content-type") ?? "", /^application\/json/)
    assert.equal(res.headers.get("x-result-truncated"), "true")
    for (const h of ["x-powered-by", "server", "access-control-allow-origin", "www-authenticate"]) assert.equal(res.headers.get(h), null, h)
  })

  it("passes a body-less status through", async () => {
    backend.respond(() => ({ status: 204 }))
    const res = await call("schools/x", { method: "DELETE" })
    assert.equal(res.status, 204)
    assert.equal(await res.text(), "")
  })
})

describe("failure handling", () => {
  let logged: string[]
  beforeEach(() => {
    logged = []
    mock.method(console, "error", (...args: unknown[]) => void logged.push(args.map(String).join(" ")))
  })
  afterEach(() => mock.restoreAll())

  it("answers 503 and contacts nothing when the proxy is not configured", async () => {
    for (const env of [{ NODE_ENV: "test" }, { NODE_ENV: "test", PLATFORM_API_URL: backend.origin }, { NODE_ENV: "test", PLATFORM_ADMIN_URL: PORTAL }, { NODE_ENV: "test", PLATFORM_API_URL: "not a url", PLATFORM_ADMIN_URL: PORTAL }]) {
      const res = await call("schools", {}, env)
      assert.equal(res.status, 503)
      assert.equal(((await res.json()) as { code: string }).code, "PROXY_NOT_CONFIGURED")
    }
    assert.equal(backend.requests.length, 0)
    assert.ok(logged.length > 0)
  })

  it("answers 502 when the backend is unreachable and 504 on a timeout, leaking nothing", async () => {
    const down = await handlePlatformProxy(browser("schools"), ["schools"], { env: baseEnv(), fetchImpl: () => Promise.reject(new TypeError("fetch failed: connect ECONNREFUSED 10.0.0.9:4000")) })
    assert.equal(down.status, 502)
    const timeout = await handlePlatformProxy(browser("schools"), ["schools"], { env: baseEnv(), fetchImpl: () => Promise.reject(new DOMException("timed out", "TimeoutError")) })
    assert.equal(timeout.status, 504)
    for (const text of [await down.text(), await timeout.text(), ...logged]) {
      assert.ok(!text.includes("10.0.0.9") && !text.includes("ECONNREFUSED") && !text.includes(backend.origin))
    }
  })

  it("enforces its own deadline on a backend that never answers (504)", async () => {
    const hangs = ((_url: unknown, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as unknown as typeof fetch
    const res = await handlePlatformProxy(browser("schools"), ["schools"], { env: baseEnv(), fetchImpl: hangs, timeoutMs: 30 })
    assert.equal(res.status, 504)
    assert.equal(((await res.json()) as { code: string }).code, "PROXY_UPSTREAM_TIMEOUT")
  })

  it("never logs or returns cookie values, passwords or request bodies", async () => {
    const password = "Sup3r-Secret-Passw0rd"
    const secretCookie = `owner_session=${OWNER_TOKEN}`
    const failing = (() => Promise.reject(new Error(`boom ${password} ${secretCookie}`))) as unknown as typeof fetch
    const res = await handlePlatformProxy(browser("auth/login", { method: "POST", body: JSON.stringify({ email: "a@b.co", password }), headers: { Cookie: secretCookie } }), ["auth", "login"], { env: baseEnv(), fetchImpl: failing })
    const everything = [await res.text(), ...logged].join("\n")
    assert.ok(!everything.includes(password))
    assert.ok(!everything.includes(OWNER_TOKEN))
    await call("schools", {}, { NODE_ENV: "test" })
    assert.ok(!logged.join("\n").includes(OWNER_TOKEN))
  })
})

describe("client address forwarding", () => {
  it("forwards nothing by default, even when the browser supplies headers", async () => {
    await call("auth/me", { headers: { "X-Forwarded-For": "6.6.6.6", "X-Real-IP": "6.6.6.6" } })
    assert.equal(backend.requests[0]!.headers["x-forwarded-for"], undefined)
  })

  it("forwards exactly one validated address from the configured trusted header", async () => {
    const env = { ...baseEnv(), PLATFORM_CLIENT_IP_HEADER: "x-real-ip" }
    await call("auth/me", { headers: { "X-Real-IP": "203.0.113.7", "X-Forwarded-For": "6.6.6.6" } }, env)
    assert.equal(backend.requests[0]!.headers["x-forwarded-for"], "203.0.113.7")
    await call("auth/me", { headers: { "X-Real-IP": "not-an-ip, 1.1.1.1" } }, env)
    assert.equal(backend.requests[1]!.headers["x-forwarded-for"], undefined)
  })

  it("with x-forwarded-for takes the entry the trusted proxy appended, ignoring what the client prepended", async () => {
    const env = { ...baseEnv(), PLATFORM_CLIENT_IP_HEADER: "x-forwarded-for", PLATFORM_TRUSTED_PROXY_HOPS: "1" }
    await call("auth/me", { headers: { "X-Forwarded-For": "6.6.6.6, 198.51.100.4" } }, env)
    assert.equal(backend.requests[0]!.headers["x-forwarded-for"], "198.51.100.4")
    const two = { ...env, PLATFORM_TRUSTED_PROXY_HOPS: "2" }
    await call("auth/me", { headers: { "X-Forwarded-For": "6.6.6.6, 198.51.100.4, 10.0.0.1" } }, two)
    assert.equal(backend.requests[1]!.headers["x-forwarded-for"], "198.51.100.4")
    await call("auth/me", { headers: { "X-Forwarded-For": "198.51.100.4" } }, two) // fewer entries than trusted hops: not trusted
    assert.equal(backend.requests[2]!.headers["x-forwarded-for"], undefined)
  })

  it("a misconfigured client-address setting fails closed (503)", async () => {
    const res = await call("auth/me", {}, { ...baseEnv(), PLATFORM_CLIENT_IP_HEADER: "x-forwarded-for" })
    assert.equal(res.status, 503)
    const res2 = await call("auth/me", {}, { ...baseEnv(), PLATFORM_CLIENT_IP_HEADER: "host" })
    assert.equal(res2.status, 503)
  })
})

describe("sign-in, session and sign-out through the proxy", () => {
  beforeEach(() => backend.respond(ownerAuthResponder("owner_session", PORTAL)))

  it("login success sets the owner cookie and the JSON never contains the token", async () => {
    const res = await call("auth/login", { method: "POST", body: JSON.stringify({ email: "owner@example.com", password: "Correct-Horse-1" }) })
    assert.equal(res.status, 200)
    const text = await res.text()
    assert.ok(!text.includes(OWNER_TOKEN))
    assert.equal((JSON.parse(text) as { data: { name: string } }).data.name, "Test Owner")
    const cookies = res.headers.getSetCookie()
    assert.equal(cookies.length, 1)
    assert.match(cookies[0]!, /^owner_session=a{64}; /)
    assert.match(cookies[0]!, /HttpOnly/)
    assert.equal(backend.requests[0]!.headers.origin, PORTAL)
  })

  it("login failure is the backend's generic 401, with no cookie", async () => {
    const res = await call("auth/login", { method: "POST", body: JSON.stringify({ email: "owner@example.com", password: "wrong" }) })
    assert.equal(res.status, 401)
    assert.deepEqual(await res.json(), { success: false, message: "Invalid email or password" })
    assert.deepEqual(res.headers.getSetCookie(), [])
  })

  it("session restoration: /me with the cookie works, without it is 401", async () => {
    const withCookie = await call("auth/me", { headers: { Cookie: `owner_session=${OWNER_TOKEN}` } })
    assert.equal(withCookie.status, 200)
    assert.equal(((await withCookie.json()) as { data: { email: string } }).data.email, "owner@example.com")
    const without = await call("auth/me")
    assert.equal(without.status, 401)
  })

  it("logout passes the cookie-clearing header through and a repeat is 401", async () => {
    const res = await call("auth/logout", { method: "POST", headers: { Cookie: `owner_session=${OWNER_TOKEN}` } })
    assert.equal(res.status, 200)
    const [cleared] = res.headers.getSetCookie()
    assert.match(cleared!, /^owner_session=; Max-Age=0;/)
    const again = await call("auth/logout", { method: "POST" })
    assert.equal(again.status, 401)
  })
})
