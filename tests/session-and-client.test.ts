import assert from "node:assert/strict"
import { after, before, beforeEach, describe, it } from "node:test"
import { z } from "zod"
import { ApiError, createApiClient, parseRetryAfter } from "../src/lib/api/client.ts"
import { describeLoginFailure } from "../src/lib/api/auth.ts"
import { fetchOwnerSession } from "../src/lib/platform-proxy/session.ts"
import { OWNER_TOKEN, ownerAuthResponder, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"

const PORTAL = "http://localhost:3001"
let backend: MockBackend
const env = (): Record<string, string | undefined> => ({ NODE_ENV: "test", PLATFORM_API_URL: backend.origin, PLATFORM_ADMIN_URL: PORTAL })

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
beforeEach(() => {
  backend.requests.length = 0
  backend.respond(ownerAuthResponder("owner_session", PORTAL))
})

describe("server-side session restoration", () => {
  it("is authenticated for a valid cookie, and sends only that cookie (no Origin) to /me", async () => {
    const session = await fetchOwnerSession(OWNER_TOKEN, { env: env() })
    assert.deepEqual(session, { status: "authenticated", owner: { id: "11111111-1111-4111-8111-111111111111", email: "owner@example.com", name: "Test Owner", mustChangePassword: false } })
    const sent = backend.requests[0]!
    assert.equal(sent.url, "/api/platform/auth/me")
    assert.equal(sent.headers.cookie, `owner_session=${OWNER_TOKEN}`)
    assert.equal(sent.headers.origin, undefined)
  })

  it("uses the production cookie name in production", async () => {
    backend.respond(ownerAuthResponder("__Host-owner_session", PORTAL))
    const session = await fetchOwnerSession(OWNER_TOKEN, { env: { ...env(), NODE_ENV: "production" } })
    assert.equal(session.status, "authenticated")
    assert.equal(backend.requests[0]!.headers.cookie, `__Host-owner_session=${OWNER_TOKEN}`)
  })

  it("is unauthenticated with no cookie (without asking the backend) or a cookie the backend rejects (expired, revoked, inactive)", async () => {
    assert.deepEqual(await fetchOwnerSession(null, { env: env() }), { status: "unauthenticated" })
    assert.equal(backend.requests.length, 0)
    assert.deepEqual(await fetchOwnerSession("f".repeat(64), { env: env() }), { status: "unauthenticated" })
  })

  it("is UNAVAILABLE, not signed out, when the backend cannot answer", async () => {
    backend.respond(() => ({ status: 500, body: { success: false, message: "boom" } }))
    assert.deepEqual(await fetchOwnerSession(OWNER_TOKEN, { env: env() }), { status: "unavailable" })
    backend.respond(() => ({ status: 200, raw: "<html>proxy error</html>" }))
    assert.deepEqual(await fetchOwnerSession(OWNER_TOKEN, { env: env() }), { status: "unavailable" })
    backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: { id: 1 } } }))
    assert.deepEqual(await fetchOwnerSession(OWNER_TOKEN, { env: env() }), { status: "unavailable" })
    backend.respond(() => ({ status: 302, headers: { Location: "http://evil.example" } }))
    assert.deepEqual(await fetchOwnerSession(OWNER_TOKEN, { env: env() }), { status: "unavailable" })
    assert.deepEqual(await fetchOwnerSession(OWNER_TOKEN, { env: env(), fetchImpl: () => Promise.reject(new Error("down")) }), { status: "unavailable" })
    assert.deepEqual(await fetchOwnerSession(OWNER_TOKEN, { env: { NODE_ENV: "test" } }), { status: "unavailable" })
  })
})

type Seen = { url: string; init: RequestInit }
function stubFetch(reply: () => Response) {
  const seen: Seen[] = []
  const fetchImpl = ((url: string, init: RequestInit) => {
    seen.push({ url, init })
    return Promise.resolve(reply())
  }) as unknown as typeof fetch
  return { seen, fetchImpl }
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } })

describe("browser API client", () => {
  const schema = z.object({ id: z.string() })

  it("parses the success envelope, sends same-origin credentials and JSON", async () => {
    const { seen, fetchImpl } = stubFetch(() => json(200, { success: true, message: "Done", data: { id: "x" }, meta: { total: 1 } }))
    const result = await createApiClient({ fetchImpl }).post("/api/platform/schools", { schema, body: { a: 1 }, query: { limit: 5, skip: undefined, q: "a b" } })
    assert.deepEqual(result, { data: { id: "x" }, message: "Done", meta: { total: 1 } })
    assert.equal(seen[0]!.url, "/api/platform/schools?limit=5&q=a+b")
    assert.equal(seen[0]!.init.credentials, "same-origin")
    assert.equal(seen[0]!.init.cache, "no-store")
    assert.equal(seen[0]!.init.body, JSON.stringify({ a: 1 }))
    const headers = seen[0]!.init.headers as Record<string, string>
    assert.equal(headers["Content-Type"], "application/json")
    assert.equal(headers.Cookie, undefined) // the browser attaches the cookie; this client never touches it
    assert.equal(headers.Authorization, undefined)
  })

  it("preserves validation details from a 400", async () => {
    const { fetchImpl } = stubFetch(() => json(400, { success: false, message: "Validation failed", errors: { adminEmail: ["Invalid email format"], x: "not-an-array" } }))
    await assert.rejects(createApiClient({ fetchImpl }).post("/api/platform/schools", { schema, body: {} }), (error: unknown) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.kind, "validation")
      assert.equal(error.status, 400)
      assert.equal(error.message, "Validation failed")
      assert.deepEqual(error.fieldErrors, { adminEmail: ["Invalid email format"] })
      return true
    })
  })

  it("401 runs the unauthorized handler exactly once, unless suppressed", async () => {
    let calls = 0
    const { fetchImpl } = stubFetch(() => json(401, { success: false, message: "Invalid or expired session" }))
    const client = createApiClient({ fetchImpl, onUnauthorized: () => void calls++ })
    await assert.rejects(client.get("/api/platform/schools", { schema }), (e: unknown) => e instanceof ApiError && e.kind === "unauthorized")
    assert.equal(calls, 1)
    await assert.rejects(client.post("/api/platform/auth/login", { schema, body: {}, suppressUnauthorizedHandler: true }), (e: unknown) => e instanceof ApiError && e.kind === "unauthorized")
    assert.equal(calls, 1)
  })

  it("403 is an error but never a sign-out", async () => {
    let calls = 0
    const { fetchImpl } = stubFetch(() => json(403, { success: false, message: "Request origin is not allowed", code: "PROXY_ORIGIN_NOT_ALLOWED" }))
    await assert.rejects(createApiClient({ fetchImpl, onUnauthorized: () => void calls++ }).get("/api/platform/schools", { schema }), (e: unknown) => {
      assert.ok(e instanceof ApiError)
      assert.equal(e.kind, "forbidden")
      assert.equal(e.code, "PROXY_ORIGIN_NOT_ALLOWED")
      return true
    })
    assert.equal(calls, 0)
  })

  it("429 carries Retry-After (seconds or HTTP date)", async () => {
    const { fetchImpl } = stubFetch(() => json(429, { success: false, message: "Too many failed attempts" }, { "Retry-After": "540" }))
    await assert.rejects(createApiClient({ fetchImpl }).post("/api/platform/auth/login", { schema, body: {} }), (e: unknown) => {
      assert.ok(e instanceof ApiError)
      assert.equal(e.kind, "rate-limited")
      assert.equal(e.retryAfterSeconds, 540)
      return true
    })
    assert.equal(parseRetryAfter("120"), 120)
    assert.equal(parseRetryAfter(new Date(Date.now() + 90_000).toUTCString(), Date.now()) !== undefined, true)
    assert.equal(parseRetryAfter("soon"), undefined)
    assert.equal(parseRetryAfter(null), undefined)
  })

  it("maps network failures, HTML error pages and malformed envelopes to typed errors", async () => {
    const offline = createApiClient({ fetchImpl: (() => Promise.reject(new TypeError("Failed to fetch"))) as unknown as typeof fetch })
    await assert.rejects(offline.get("/api/platform/schools", { schema }), (e: unknown) => e instanceof ApiError && e.kind === "network" && e.status === 0)

    const html = createApiClient({ fetchImpl: stubFetch(() => new Response("<html>Bad gateway</html>", { status: 502 })).fetchImpl })
    await assert.rejects(html.get("/api/platform/schools", { schema }), (e: unknown) => e instanceof ApiError && e.kind === "server" && e.status === 502)

    const wrongShape = createApiClient({ fetchImpl: stubFetch(() => json(200, { success: true, message: "ok", data: { id: 5 } })).fetchImpl })
    await assert.rejects(wrongShape.get("/api/platform/schools", { schema }), (e: unknown) => e instanceof ApiError && e.kind === "unexpected")

    const notEnvelope = createApiClient({ fetchImpl: stubFetch(() => json(200, { hello: "world" })).fetchImpl })
    await assert.rejects(notEnvelope.get("/api/platform/schools", { schema }), (e: unknown) => e instanceof ApiError && e.kind === "unexpected")
  })

  it("refuses to call anything outside /api/platform/", async () => {
    const client = createApiClient({ fetchImpl: stubFetch(() => json(200, {})).fetchImpl })
    for (const path of ["/api/schools", "https://evil.example/api/platform/x", "/api/platform/../admin", "/api/platform//x", "/api/platform/x?y=1"]) {
      await assert.rejects(client.get(path, { schema }), /Owner API paths/, path)
    }
  })

  it("an ApiError never contains request data", async () => {
    const password = "Sup3r-Secret-Passw0rd"
    const { fetchImpl } = stubFetch(() => json(401, { success: false, message: "Invalid email or password" }))
    try {
      await createApiClient({ fetchImpl }).post("/api/platform/auth/login", { schema, body: { email: "a@b.co", password }, suppressUnauthorizedHandler: true })
      assert.fail("should have thrown")
    } catch (error) {
      assert.ok(!JSON.stringify({ m: (error as Error).message, s: (error as Error).stack ?? "" }).includes(password))
    }
  })
})

describe("sign-in messages", () => {
  const err = (kind: ApiError["kind"], extra: Partial<ConstructorParameters<typeof ApiError>[0]> = {}) => new ApiError({ message: "backend text", status: 1, kind, ...extra })
  it("keeps the 401 message generic", () => {
    assert.equal(describeLoginFailure(err("unauthorized")), "Invalid email or password.")
    assert.ok(!/inactive|unknown|no such|not found/i.test(describeLoginFailure(err("unauthorized"))))
  })
  it("tells the user how long to wait on 429", () => {
    assert.match(describeLoginFailure(err("rate-limited", { retryAfterSeconds: 540 })), /9 minutes/)
    assert.match(describeLoginFailure(err("rate-limited", { retryAfterSeconds: 10 })), /1 minute\./)
    assert.match(describeLoginFailure(err("rate-limited")), /wait a few minutes/)
  })
  it("distinguishes network and server failures and never shows backend text for 5xx or forbidden", () => {
    assert.match(describeLoginFailure(err("network")), /Could not reach/)
    assert.match(describeLoginFailure(err("server")), /unavailable/)
    assert.ok(!describeLoginFailure(err("forbidden")).includes("backend text"))
    assert.match(describeLoginFailure(new Error("x")), /Something went wrong/)
  })
})
