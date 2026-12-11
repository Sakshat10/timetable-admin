import assert from "node:assert/strict"
import { after, before, beforeEach, describe, it } from "node:test"
import { ApiError, createApiClient } from "../src/lib/api/client.ts"
import { createSchoolsApi, type CreateSchoolRequest } from "../src/lib/api/schools.ts"
import { handlePlatformProxy } from "../src/lib/platform-proxy/handler.ts"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"
import { REGISTRATION_CODE_PREFIX, school, schoolsResponder, uuid, type MockSchool } from "./helpers/schools-backend.ts"

// The whole chain a browser uses: schools client -> same-origin proxy handler -> (mock) backend. The only thing replaced is the network hop from the browser to the
// portal, so every request goes through the proxy's real path, origin and cookie rules.

const PORTAL = "http://localhost:3001"
let backend: MockBackend
let schools: MockSchool[]
let seenPaths: string[]
let unauthorizedCalls: number

const env = (): Record<string, string | undefined> => ({ NODE_ENV: "test", PLATFORM_API_URL: backend.origin, PLATFORM_ADMIN_URL: PORTAL })

/** What the browser does: a relative same-origin URL, cookies attached by the browser, Origin on state-changing requests. */
function browserFetch(token: string | null = OWNER_TOKEN): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    seenPaths.push(path)
    const url = new URL(path, PORTAL)
    const headers = new Headers(init?.headers)
    if (init?.method && init.method !== "GET") headers.set("Origin", PORTAL)
    if (token !== null) headers.set("Cookie", `owner_session=${token}`)
    const segments = url.pathname.slice("/api/platform/".length).split("/")
    return handlePlatformProxy(new Request(url, { method: init?.method ?? "GET", headers, body: init?.body ?? undefined }), segments, { env: env() })
  }) as typeof fetch
}

const makeApi = (token: string | null = OWNER_TOKEN) => createSchoolsApi(createApiClient({ fetchImpl: browserFetch(token), onUnauthorized: () => void unauthorizedCalls++ }))

const validCreate = (patch: Partial<CreateSchoolRequest> = {}): CreateSchoolRequest => ({
  schoolName: "Greenfield High",
  shortCode: "GREENFIELD-HS",
  schoolType: "SECONDARY",
  subscriptionPlan: "starter",
  subscriptionStatus: "TRIAL",
  subscriptionStartDate: "2026-12-06",
  subscriptionEndDate: "2027-12-06",
  ...patch,
})

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
beforeEach(() => {
  schools = [
    school(1, { createdAt: "2026-03-01T00:00:00.000Z" }),
    school(2, { createdAt: "2026-02-01T00:00:00.000Z", status: "SUSPENDED" }),
    school(3, { createdAt: "2026-01-01T00:00:00.000Z", subscription: null }),
    school(4, { createdAt: "2025-12-01T00:00:00.000Z", subscription: { plan: "growth", status: "TRIAL", startDate: "2026-01-01", endDate: "2099-01-01" }, admins: [] }),
  ]
  backend.requests.length = 0
  seenPaths = []
  unauthorizedCalls = 0
  backend.respond(schoolsResponder({ cookie: "owner_session", adminOrigin: PORTAL, schools }))
})

const urlsToBackend = () => backend.requests.filter((r) => r.url.startsWith("/api/platform/schools")).map((r) => `${r.method} ${r.url}`)

describe("schools list", () => {
  it("lists schools newest first and maps every field the backend returns", async () => {
    const result = await makeApi().list({ limit: 20, offset: 0 })
    assert.equal(result.total, 4)
    assert.equal(result.limit, 20)
    assert.equal(result.offset, 0)
    assert.deepEqual(result.items.map((s) => s.name), ["Sentinel School 1", "Sentinel School 2", "Sentinel School 3", "Sentinel School 4"])
    const first = result.items[0]!
    assert.deepEqual(Object.keys(first).sort(), ["access", "adminCount", "code", "createdAt", "id", "name", "schoolType", "status", "subscription"])
    assert.equal(first.code, "SENT-1")
    assert.equal(first.adminCount, 1)
    assert.deepEqual(first.subscription, { plan: "starter", status: "ACTIVE", startDate: "2026-01-01", endDate: "2099-12-31" })
    assert.deepEqual(first.access, { allowed: true, code: null })
  })

  it("shows the backend's own access verdict and never recomputes it", async () => {
    const result = await makeApi().list({})
    assert.deepEqual(result.items[1]!.access, { allowed: false, code: "SCHOOL_SUSPENDED" })
    // a school the backend says is refused for an expired subscription stays refused, whatever its dates look like
    schools[0]!.subscription = { plan: "starter", status: "EXPIRED", startDate: "2026-01-01", endDate: "2099-12-31" }
    const again = await makeApi().list({})
    assert.deepEqual(again.items[0]!.access, { allowed: false, code: "SUBSCRIPTION_EXPIRED" })
  })

  it("handles a school with no subscription", async () => {
    const result = await makeApi().list({})
    const none = result.items.find((s) => s.name === "Sentinel School 3")!
    assert.equal(none.subscription, null)
    assert.deepEqual(none.access, { allowed: true, code: null })
  })

  it("sends search and filters to the backend as query parameters, and the backend does the filtering", async () => {
    const api = makeApi()
    const searched = await api.list({ search: "sentinel school 2", limit: 20, offset: 0 })
    assert.deepEqual(searched.items.map((s) => s.name), ["Sentinel School 2"])
    assert.match(backend.requests.at(-1)!.url, /[?&]search=sentinel\+school\+2/)

    const suspended = await api.list({ status: "SUSPENDED" })
    assert.deepEqual(suspended.items.map((s) => s.name), ["Sentinel School 2"])
    assert.match(backend.requests.at(-1)!.url, /[?&]status=SUSPENDED/)

    const trial = await api.list({ subscriptionStatus: "TRIAL" })
    assert.deepEqual(trial.items.map((s) => s.name), ["Sentinel School 4"])

    const none = await api.list({ subscriptionStatus: "NONE" })
    assert.deepEqual(none.items.map((s) => s.name), ["Sentinel School 3"])
    assert.match(backend.requests.at(-1)!.url, /[?&]subscriptionStatus=NONE/)
  })

  it("omits unset parameters instead of sending them empty", async () => {
    await makeApi().list({ search: undefined, status: undefined, limit: 20, offset: 0 })
    assert.equal(backend.requests.at(-1)!.url, "/api/platform/schools?limit=20&offset=0")
  })

  it("pages with the backend's limit/offset and reports the backend's total", async () => {
    const api = makeApi()
    const page1 = await api.list({ limit: 3, offset: 0 })
    const page2 = await api.list({ limit: 3, offset: 3 })
    assert.equal(page1.items.length, 3)
    assert.equal(page2.items.length, 1)
    assert.equal(page1.total, 4)
    assert.equal(page2.total, 4)
    assert.equal(page2.offset, 3)
    assert.equal(page2.items[0]!.name, "Sentinel School 4")
  })

  it("returns an empty list (total 0) when nothing matches", async () => {
    const result = await makeApi().list({ search: "no such school" })
    assert.deepEqual({ items: result.items, total: result.total }, { items: [], total: 0 })
  })

  it("surfaces the backend's own validation message for a refused query", async () => {
    await assert.rejects(makeApi().list({ limit: 500 }), (error: unknown) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.kind, "validation")
      assert.deepEqual(error.fieldErrors.limit, ["limit must be between 1 and 200"])
      return true
    })
  })

  it("reports API errors by kind: 500, 403, network, and an unexpected reply", async () => {
    backend.respond(() => ({ status: 500, body: { success: false, message: "internal detail that must not be shown" } }))
    await assert.rejects(makeApi().list({}), (e: unknown) => e instanceof ApiError && e.kind === "server")
    backend.respond(() => ({ status: 403, body: { success: false, message: "Request origin is not allowed" } }))
    await assert.rejects(makeApi().list({}), (e: unknown) => e instanceof ApiError && e.kind === "forbidden" && e.message === "Request origin is not allowed")
    backend.respond(() => ({ status: 200, raw: "<html>gateway</html>" }))
    await assert.rejects(makeApi().list({}), (e: unknown) => e instanceof ApiError && e.kind === "unexpected")
    // a reply with the right envelope but the wrong data shape is not trusted
    backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: [{ id: "x" }], meta: { total: 1, limit: 1, offset: 0 } } }))
    await assert.rejects(makeApi().list({}), (e: unknown) => e instanceof ApiError && e.kind === "unexpected" && e.code === "RESPONSE_SHAPE")
    // missing paging meta is also not trusted
    backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: [] } }))
    await assert.rejects(makeApi().list({}), (e: unknown) => e instanceof ApiError && e.kind === "unexpected")
    const down = createSchoolsApi(createApiClient({ fetchImpl: () => Promise.reject(new TypeError("fetch failed")) }))
    await assert.rejects(down.list({}), (e: unknown) => e instanceof ApiError && e.kind === "network")
  })
})

describe("school details", () => {
  it("loads the school, its administrators and its recent audit events from ONE request", async () => {
    const detail = await makeApi().get(uuid(1))
    assert.equal(detail.name, "Sentinel School 1")
    assert.equal(detail.admins.length, 1)
    assert.deepEqual(detail.admins[0], schools[0]!.admins[0])
    assert.equal(detail.recentAuditEvents.length, 1)
    assert.equal(detail.recentAuditEvents[0]!.action, "SCHOOL_CREATED")
    assert.deepEqual(urlsToBackend(), [`GET /api/platform/schools/${uuid(1)}`])
  })

  it("handles a missing subscription and no administrators", async () => {
    const noSub = await makeApi().get(uuid(3))
    assert.equal(noSub.subscription, null)
    assert.deepEqual(noSub.access, { allowed: true, code: null })
    const noAdmins = await makeApi().get(uuid(4))
    assert.deepEqual(noAdmins.admins, [])
  })

  it("shows a suspended school as suspended, with the backend's refusal code", async () => {
    const detail = await makeApi().get(uuid(2))
    assert.equal(detail.status, "SUSPENDED")
    assert.deepEqual(detail.access, { allowed: false, code: "SCHOOL_SUSPENDED" })
  })

  it("reports a school that does not exist as not-found", async () => {
    await assert.rejects(makeApi().get(uuid(99)), (e: unknown) => e instanceof ApiError && e.kind === "not-found" && e.message === "School not found")
  })

  it("refuses an invalid or missing school id before any request is made", async () => {
    const api = makeApi()
    for (const bad of ["", "abc", "../admin", `${uuid(1)}/../../x`, "undefined", `${uuid(1)}?x=1`, "00000000-0000-4000-8000-00000000000g"]) {
      await assert.rejects(api.get(bad), /must be a UUID/, `id ${JSON.stringify(bad)}`)
    }
    assert.equal(seenPaths.length, 0)
    assert.equal(backend.requests.length, 0)
  })

  it("surfaces failed requests for the details page", async () => {
    backend.respond(() => ({ status: 503, body: { success: false, message: "down" } }))
    await assert.rejects(makeApi().get(uuid(1)), (e: unknown) => e instanceof ApiError && e.kind === "server")
  })

  it("can read the subscription and the administrators separately (same data the details reply carries)", async () => {
    const api = makeApi()
    const sub = await api.getSubscription(uuid(1))
    assert.deepEqual(sub, { schoolId: uuid(1), schoolStatus: "ACTIVE", subscription: schools[0]!.subscription, access: { allowed: true, code: null } })
    const admins = await api.listAdmins(uuid(1))
    assert.equal(admins.length, 1)
    assert.equal(admins[0]!.email, "admin1@sentinel-1.example")
    assert.equal((await api.getSubscription(uuid(3))).subscription, null)
    assert.deepEqual(await api.listAdmins(uuid(4)), [])
  })
})

describe("create school", () => {
  it("creates a school and returns its one-time registration code (no administrator, no temporary password)", async () => {
    const created = await makeApi().create(validCreate())
    assert.equal(created.schoolName, "Greenfield High")
    assert.equal(created.schoolCode, "GREENFIELD-HS")
    assert.ok(created.registrationInvitation.registrationCode.startsWith(REGISTRATION_CODE_PREFIX))
    assert.equal(created.registrationInvitation.status, "PENDING")
    assert.equal(created.registrationInvitation.adminCount, 0)
    assert.equal(created.registrationInvitation.canGenerate, false)
    assert.ok(!("temporaryPassword" in created) && !("adminEmail" in created) && !("adminName" in created))
    assert.deepEqual(created.subscription, { plan: "starter", status: "TRIAL", startDate: "2026-12-06", endDate: "2027-12-06" })
    assert.match(created.schoolId, /^[0-9a-f-]{36}$/)
    assert.deepEqual(schools.at(-1)!.admins, [], "no administrator is created with the school")
  })

  it("sends exactly the backend's field names (no administrator fields), through the proxy, with the owner's Origin and cookie", async () => {
    await makeApi().create(validCreate())
    const sent = backend.requests.find((r) => r.method === "POST")!
    assert.equal(sent.url, "/api/platform/schools")
    assert.equal(sent.headers.origin, PORTAL)
    assert.equal(sent.headers.cookie, `owner_session=${OWNER_TOKEN}`)
    assert.deepEqual(Object.keys(JSON.parse(sent.body) as object).sort(), ["schoolName", "schoolType", "shortCode", "subscriptionEndDate", "subscriptionPlan", "subscriptionStartDate", "subscriptionStatus"])
  })

  it("never lets the client supply the school id, and the backend refuses the old administrator fields", async () => {
    await assert.rejects(
      makeApi().create({ ...validCreate(), schoolId: uuid(77) } as unknown as CreateSchoolRequest),
      (e: unknown) => e instanceof ApiError && e.kind === "validation" && "schoolId" in e.fieldErrors
    )
    await assert.rejects(
      makeApi().create({ ...validCreate(), adminEmail: "a@b.example" } as unknown as CreateSchoolRequest),
      (e: unknown) => e instanceof ApiError && e.kind === "validation" && "adminEmail" in e.fieldErrors
    )
  })

  it("maps the backend's validation errors to the fields they belong to (missing name, unsupported status, bad dates)", async () => {
    const api = makeApi()
    await assert.rejects(api.create(validCreate({ schoolName: "" })), (e: unknown) => e instanceof ApiError && e.kind === "validation" && e.fieldErrors.schoolName?.[0] === "schoolName is required")
    await assert.rejects(
      api.create(validCreate({ subscriptionStatus: "EXPIRED" as unknown as "TRIAL" })),
      (e: unknown) => e instanceof ApiError && e.kind === "validation" && e.fieldErrors.subscriptionStatus !== undefined
    )
    await assert.rejects(
      api.create(validCreate({ subscriptionStartDate: "2027-01-02", subscriptionEndDate: "2027-01-01" })),
      (e: unknown) => e instanceof ApiError && e.kind === "validation" && e.fieldErrors.subscriptionEndDate !== undefined
    )
    assert.equal(schools.length, 4, "nothing was created by a refused request")
  })

  it("reports a duplicate school code as a 409 conflict with the backend's message, and creates nothing", async () => {
    const api = makeApi()
    await api.create(validCreate())
    await assert.rejects(api.create(validCreate({ shortCode: "greenfield-hs" })), (e: unknown) => e instanceof ApiError && e.kind === "conflict" && e.status === 409 && e.message === "School code already exists")
    assert.equal(schools.filter((s) => s.code === "GREENFIELD-HS").length, 1)
  })

  it("refuses a response without a registration code rather than showing a school with no way in", async () => {
    backend.respond(() => ({
      status: 201,
      body: { success: true, message: "ok", data: { schoolId: uuid(9), schoolName: "X", schoolCode: "X", schoolType: "PRIMARY", subscription: null, registrationInvitation: { schoolId: uuid(9), status: "PENDING", createdAt: "2026-12-06T12:00:00.000Z", expiresAt: "2026-12-07T12:00:00.000Z", consumedAt: null, revokedAt: null, adminCount: 0, canGenerate: false } } },
    }))
    await assert.rejects(makeApi().create(validCreate()), (e: unknown) => e instanceof ApiError && e.kind === "unexpected")
  })

  it("does not echo a registration code in any error", async () => {
    const api = makeApi()
    const errors: unknown[] = []
    await api.create(validCreate())
    for (const attempt of [validCreate(), validCreate({ schoolName: "" })]) {
      try {
        await api.create(attempt)
      } catch (error) {
        errors.push(error)
      }
    }
    assert.equal(errors.length, 2)
    for (const error of errors) assert.ok(!JSON.stringify(error, Object.getOwnPropertyNames(error as object)).includes(REGISTRATION_CODE_PREFIX))
  })
})

describe("registration invitations", () => {
  const pending = (n: number) => school(n, { admins: [], invitation: { createdAt: "2026-12-06T10:00:00.000Z", expiresAt: "2026-12-07T10:00:00.000Z", consumedAt: null, revokedAt: null } })

  it("reads the status (never the code): CONSUMED for a school whose administrator registered, NONE for one without any code", async () => {
    const api = makeApi()
    const consumed = await api.getInvitation(uuid(1))
    assert.equal(consumed.status, "CONSUMED")
    assert.equal(consumed.adminCount, 1)
    assert.equal(consumed.canGenerate, false)
    assert.ok(!("registrationCode" in consumed))
    schools.push(school(40, { admins: [], invitation: null }))
    const none = await api.getInvitation(uuid(40))
    assert.deepEqual([none.status, none.canGenerate, none.createdAt], ["NONE", true, null])
    assert.equal(backend.requests.at(-1)!.url, `/api/platform/schools/${uuid(40)}/registration-invitation`)
  })

  it("revokes a pending code, then generates a new one (shown once), with the owner's Origin and no body", async () => {
    schools.push(pending(41))
    const api = makeApi()
    const revoked = await api.revokeInvitation(uuid(41))
    assert.equal(revoked.status, "REVOKED")
    assert.equal(revoked.canGenerate, true)
    const sent = backend.requests.at(-1)!
    assert.equal(sent.url, `/api/platform/schools/${uuid(41)}/registration-invitation/revoke`)
    assert.equal(sent.method, "POST")
    assert.equal(sent.headers.origin, PORTAL)
    assert.ok(sent.body === "" || sent.body === "{}")
    const issued = await api.generateInvitation(uuid(41))
    assert.equal(issued.status, "PENDING")
    assert.ok(issued.registrationCode.startsWith(REGISTRATION_CODE_PREFIX))
    assert.equal(backend.requests.at(-1)!.url, `/api/platform/schools/${uuid(41)}/registration-invitation`)
    assert.equal((await api.getInvitation(uuid(41))).status, "PENDING")
  })

  it("passes the backend's refusals through as conflicts with their codes: a pending code, a school with an administrator, nothing to revoke", async () => {
    schools.push(pending(42))
    const api = makeApi()
    await assert.rejects(api.generateInvitation(uuid(42)), (e: unknown) => e instanceof ApiError && e.kind === "conflict" && e.code === "INVITATION_PENDING")
    await assert.rejects(api.generateInvitation(uuid(1)), (e: unknown) => e instanceof ApiError && e.kind === "conflict" && e.code === "SCHOOL_HAS_ADMIN")
    await assert.rejects(api.revokeInvitation(uuid(1)), (e: unknown) => e instanceof ApiError && e.kind === "conflict" && e.code === "NO_PENDING_INVITATION")
    await assert.rejects(api.getInvitation(uuid(99)), (e: unknown) => e instanceof ApiError && e.kind === "not-found")
  })

  it("refuses a generation reply without a code, and never builds a path from an unchecked id", async () => {
    backend.respond(() => ({ status: 201, body: { success: true, message: "ok", data: { schoolId: uuid(1), status: "PENDING", createdAt: "x", expiresAt: "y", consumedAt: null, revokedAt: null, adminCount: 0, canGenerate: false } } }))
    await assert.rejects(makeApi().generateInvitation(uuid(1)), (e: unknown) => e instanceof ApiError && e.kind === "unexpected")
    await assert.rejects(makeApi().generateInvitation("../../admin/login"), /must be a UUID/)
  })

  it("the owner proxy marks the code responses no-store", async () => {
    schools.push(school(43, { admins: [], invitation: null }))
    const headers = new Headers({ Cookie: `owner_session=${OWNER_TOKEN}`, Origin: PORTAL })
    const response = await handlePlatformProxy(new Request(`${PORTAL}/api/platform/schools/${uuid(43)}/registration-invitation`, { method: "POST", headers }), ["schools", uuid(43), "registration-invitation"], { env: env() })
    assert.equal(response.status, 201)
    assert.equal(response.headers.get("cache-control"), "no-store")
  })
})

describe("suspend and reactivate", () => {
  it("suspends with an optional reason, through the proxy, and returns the backend's message and the school", async () => {
    const result = await makeApi().suspend(uuid(1), "  Unpaid invoice  ")
    assert.match(result.message, /^School suspended/)
    assert.equal(result.school.status, "SUSPENDED")
    assert.equal(result.school.previousStatus, "ACTIVE")
    assert.deepEqual(result.school.access, { allowed: false, code: "SCHOOL_SUSPENDED" })
    const sent = backend.requests.find((r) => r.method === "PATCH")!
    assert.equal(sent.url, `/api/platform/schools/${uuid(1)}/suspend`)
    assert.deepEqual(JSON.parse(sent.body), { reason: "Unpaid invoice" })
    assert.equal(sent.headers.origin, PORTAL)
  })

  it("sends an empty body when no reason is given (a blank reason is not sent)", async () => {
    await makeApi().suspend(uuid(1), "   ")
    assert.deepEqual(JSON.parse(backend.requests.find((r) => r.method === "PATCH")!.body), {})
  })

  it("reactivates, and passes the backend's access verdict through when the subscription still refuses the school", async () => {
    schools[1]!.subscription = { plan: "starter", status: "EXPIRED", startDate: "2026-01-01", endDate: "2026-02-01" }
    const result = await makeApi().reactivate(uuid(2))
    assert.equal(result.school.status, "ACTIVE")
    assert.equal(result.school.previousStatus, "SUSPENDED")
    assert.deepEqual(result.school.access, { allowed: false, code: "SUBSCRIPTION_EXPIRED" })
    assert.match(result.message, /access is still refused/)
  })

  it("answers 409 NO_CHANGE as a conflict with its code, and changes nothing", async () => {
    const api = makeApi()
    await assert.rejects(api.reactivate(uuid(1)), (e: unknown) => e instanceof ApiError && e.kind === "conflict" && e.code === "NO_CHANGE" && e.message === "School is not suspended")
    await assert.rejects(api.suspend(uuid(2)), (e: unknown) => e instanceof ApiError && e.kind === "conflict" && e.code === "NO_CHANGE" && e.message === "School is already suspended")
    assert.equal(schools[0]!.status, "ACTIVE")
    assert.equal(schools[1]!.status, "SUSPENDED")
  })

  it("reports an unknown school as not-found", async () => {
    await assert.rejects(makeApi().suspend(uuid(99)), (e: unknown) => e instanceof ApiError && e.kind === "not-found")
  })

  it("is refused without the portal's Origin (the proxy attaches it only for a same-origin browser request)", async () => {
    const wrongOrigin: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), PORTAL)
      const headers = new Headers(init?.headers)
      headers.set("Origin", "https://evil.example")
      headers.set("Cookie", `owner_session=${OWNER_TOKEN}`)
      return handlePlatformProxy(new Request(url, { method: init?.method ?? "GET", headers, body: init?.body ?? undefined }), url.pathname.slice("/api/platform/".length).split("/"), { env: env() })
    }) as typeof fetch
    const api = createSchoolsApi(createApiClient({ fetchImpl: wrongOrigin }))
    await assert.rejects(api.suspend(uuid(1)), (e: unknown) => e instanceof ApiError && e.kind === "forbidden")
    assert.equal(schools[0]!.status, "ACTIVE")
    assert.equal(backend.requests.filter((r) => r.method === "PATCH").length, 0, "the proxy refused before the backend was contacted")
  })
})

describe("same-origin only", () => {
  it("every request is a relative /api/platform/ path: no backend URL, no direct browser-to-backend call", async () => {
    const api = makeApi()
    await api.list({ limit: 20 })
    await api.get(uuid(1))
    await api.getSubscription(uuid(1))
    await api.listAdmins(uuid(1))
    await api.create(validCreate())
    await api.suspend(uuid(2)).catch(() => undefined)
    await api.reactivate(uuid(2))
    assert.ok(seenPaths.length >= 7)
    for (const path of seenPaths) {
      assert.ok(path.startsWith("/api/platform/"), path)
      assert.ok(!path.includes("://") && !path.includes(backend.origin), path)
    }
  })

  it("the API client refuses any path outside /api/platform/", async () => {
    const client = createApiClient({ fetchImpl: browserFetch() })
    const { z } = await import("zod")
    for (const path of ["http://127.0.0.1:4000/api/platform/schools", "/api/admin/schools", "//evil.example/api/platform/", "/api/platform/../admin", "/api/platform/schools?x=1"]) {
      await assert.rejects(client.get(path, { schema: z.unknown() }), /Owner API paths must start with/, path)
    }
    assert.equal(seenPaths.length, 0)
  })
})
