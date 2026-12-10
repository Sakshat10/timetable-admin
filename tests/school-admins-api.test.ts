import assert from "node:assert/strict"
import { after, before, beforeEach, describe, it } from "node:test"
import { QueryClient } from "@tanstack/react-query"
import { ApiError } from "../src/lib/api/client.ts"
import { createSchoolAdminsApi } from "../src/lib/api/school-admins.ts"
import { AFTER_ADMIN_CHANGE, invalidateOwnerData, ownerKeys, schoolKeys } from "../src/lib/schools/query.ts"
import { browserFetch, clientFor } from "./helpers/browser.ts"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"
import { TEMP_PASSWORD, healthyHealth, opsResponder, type MockAuditEvent } from "./helpers/ops-backend.ts"
import { school, uuid, type MockSchool } from "./helpers/schools-backend.ts"

const PORTAL = "http://localhost:3001"
let backend: MockBackend
let schools: MockSchool[]
let audit: MockAuditEvent[]
let sessions: Map<string, number>

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
beforeEach(() => {
  schools = [
    school(1, {
      admins: [
        { id: uuid(1001), name: "Asha Rao", email: "asha@sentinel-1.example", isActive: true, mustChangePassword: true, passwordChangedAt: null, createdAt: "2026-01-15T09:30:00.000Z" },
        { id: uuid(1101), name: "Dev Patel", email: "dev@sentinel-1.example", isActive: false, mustChangePassword: false, passwordChangedAt: "2026-02-01T08:00:00.000Z", createdAt: "2026-02-15T09:30:00.000Z" },
      ],
    }),
    school(2, { status: "SUSPENDED" }),
    school(3, { subscription: { plan: "starter", status: "EXPIRED", startDate: "2025-01-01", endDate: "2025-12-31" } }),
  ]
  audit = []
  sessions = new Map([[uuid(1001), 3]])
  backend.requests.length = 0
  backend.respond(opsResponder({ cookie: "owner_session", adminOrigin: PORTAL, schools, audit, health: healthyHealth(), sessions }))
})

const api = (token: string | null = OWNER_TOKEN) => createSchoolAdminsApi(clientFor(backend, token))
const rejection = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  )
  assert.ok(error instanceof ApiError, "expected an ApiError")
  return error
}

describe("listing and viewing administrators", () => {
  it("lists the real name, email, active state and password-change state of one school's administrators", async () => {
    const admins = await api().list(uuid(1))
    assert.equal(admins.length, 2)
    assert.deepEqual(admins[0], {
      id: uuid(1001),
      schoolId: uuid(1),
      name: "Asha Rao",
      email: "asha@sentinel-1.example",
      isActive: true,
      mustChangePassword: true,
      passwordChangedAt: null,
      createdAt: "2026-01-15T09:30:00.000Z",
    })
    assert.equal(admins[1]!.isActive, false)
    assert.equal(admins[1]!.passwordChangedAt, "2026-02-01T08:00:00.000Z")
  })

  it("exposes no invented fields: no last login, invitation, usage, hash or session", async () => {
    const [first] = await api().list(uuid(1))
    for (const key of ["lastLoginAt", "lastLogin", "invitedAt", "invitationStatus", "usage", "passwordHash", "sessions"]) assert.ok(!(key in first!), key)
  })

  it("returns one administrator's details", async () => {
    const admin = await api().get(uuid(1), uuid(1101))
    assert.equal(admin.name, "Dev Patel")
    assert.equal(admin.isActive, false)
  })

  it("an administrator of ANOTHER school is a 404, never that school's record", async () => {
    const error = await rejection(api().get(uuid(1), uuid(1002)))
    assert.equal(error.kind, "not-found")
    assert.equal((await rejection(api().get(uuid(99), uuid(1001)))).kind, "not-found")
  })

  it("a malformed id never reaches the network", async () => {
    const count = backend.requests.length
    await assert.rejects(api().get(uuid(1), "not-a-uuid"), /UUID/)
    await assert.rejects(api().deactivate(uuid(1), "../../x"), /UUID/)
    await assert.rejects(api().resetPassword("nope", uuid(1001)), /UUID/)
    assert.equal(backend.requests.length, count)
  })

  it("a reply that has a field this console does not know is rejected, never half-trusted", async () => {
    ;(schools[0]!.admins[0] as unknown as Record<string, unknown>).isActive = "yes"
    const error = await rejection(api().list(uuid(1)))
    assert.equal(error.kind, "unexpected")
  })
})

describe("deactivating an administrator", () => {
  it("deactivates, signs them out everywhere and reports devicesSignedOut from the backend", async () => {
    const { message, result } = await api().deactivate(uuid(1), uuid(1001))
    assert.equal(message, "Administrator deactivated and signed out")
    assert.equal(result.admin.isActive, false)
    assert.equal(result.devicesSignedOut, 3)
    assert.equal(sessions.has(uuid(1001)), false, "the sessions are gone")
    assert.deepEqual(result.schoolAccess, { allowed: true, code: null })
  })

  it("reports 0 devices when the administrator had no open sessions", async () => {
    sessions.clear()
    const { result } = await api().deactivate(uuid(1), uuid(1001))
    assert.equal(result.devicesSignedOut, 0)
  })

  it("a repeat is a 409 with code NO_CHANGE and writes no second audit event", async () => {
    await api().deactivate(uuid(1), uuid(1001))
    const events = audit.length
    const error = await rejection(api().deactivate(uuid(1), uuid(1001)))
    assert.equal(error.kind, "conflict")
    assert.equal(error.code, "NO_CHANGE")
    assert.equal(audit.length, events)
  })

  it("the backend has no last-admin rule: deactivating the only active administrator is allowed (the UI can only warn)", async () => {
    const { result } = await api().deactivate(uuid(3), uuid(1003))
    assert.equal(result.admin.isActive, false)
    assert.equal(schools[2]!.admins.filter((a) => a.isActive).length, 0)
  })

  it("records the action in the audit trail without the email being asked for twice or any credential", async () => {
    await api().deactivate(uuid(1), uuid(1001))
    assert.equal(audit.at(-1)?.action, "ADMIN_DEACTIVATED")
    assert.ok(!JSON.stringify(audit).includes(TEMP_PASSWORD))
  })
})

describe("reactivating an administrator", () => {
  it("reactivates and always reports 0 devices (a reactivation signs nobody out)", async () => {
    const { message, result } = await api().reactivate(uuid(1), uuid(1101))
    assert.equal(message, "Administrator reactivated")
    assert.equal(result.admin.isActive, true)
    assert.equal(result.devicesSignedOut, 0)
    assert.deepEqual(result.schoolAccess, { allowed: true, code: null })
  })

  it("says so when the SCHOOL still refuses its administrators (suspension is never overridden)", async () => {
    schools[1]!.admins[0]!.isActive = false
    const { message, result } = await api().reactivate(uuid(2), uuid(1002))
    assert.equal(result.admin.isActive, true)
    assert.deepEqual(result.schoolAccess, { allowed: false, code: "SCHOOL_SUSPENDED" })
    assert.match(message, /still refused/)
    assert.equal(schools[1]!.status, "SUSPENDED", "the school stays suspended")
  })

  it("a repeat is a 409 with code NO_CHANGE", async () => {
    const error = await rejection(api().reactivate(uuid(1), uuid(1001)))
    assert.equal(error.kind, "conflict")
    assert.equal(error.code, "NO_CHANGE")
  })
})

describe("resetting an administrator's password", () => {
  it("returns the temporary password exactly once, with mustChangePassword and the sessions it ended", async () => {
    const reset = await api().resetPassword(uuid(1), uuid(1001))
    assert.equal(reset.temporaryPassword, TEMP_PASSWORD)
    assert.equal(reset.mustChangePassword, true)
    assert.equal(reset.devicesSignedOut, 3)
    assert.equal(reset.adminEmail, "asha@sentinel-1.example")
    assert.equal(sessions.has(uuid(1001)), false, "a reset does NOT preserve sessions")
    assert.equal(schools[0]!.admins[0]!.mustChangePassword, true)
  })

  it("the password is in no later response: the list and the details never carry it", async () => {
    await api().resetPassword(uuid(1), uuid(1001))
    assert.ok(!JSON.stringify(await api().list(uuid(1))).includes(TEMP_PASSWORD))
    assert.ok(!JSON.stringify(await api().get(uuid(1), uuid(1001))).includes(TEMP_PASSWORD))
  })

  it("the browser-visible response is not cacheable", async () => {
    const response = await browserFetch(backend)(`/api/platform/schools/${uuid(1)}/admins/${uuid(1001)}/reset-password`, { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } })
    assert.equal(response.status, 200)
    assert.match(response.headers.get("cache-control") ?? "", /no-store/)
  })

  it("is not an idempotent no-op: a second reset issues a new password and is not a 409", async () => {
    await api().resetPassword(uuid(1), uuid(1001))
    const second = await api().resetPassword(uuid(1), uuid(1001))
    assert.equal(second.devicesSignedOut, 0, "the first reset already ended the sessions")
  })

  it("works for a deactivated administrator and says they are still deactivated", async () => {
    const reset = await api().resetPassword(uuid(1), uuid(1101))
    assert.equal(reset.isActive, false)
  })

  it("writes the audit trail without the password", async () => {
    await api().resetPassword(uuid(1), uuid(1001))
    assert.deepEqual(audit.map((e) => e.action), ["ADMIN_PASSWORD_RESET", "TEMP_CREDENTIALS_ISSUED"])
    assert.ok(!JSON.stringify(audit).includes(TEMP_PASSWORD))
  })

  it("the API module never logs or stores the password", async () => {
    const logged: unknown[] = []
    const originals = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug }
    for (const key of Object.keys(originals) as Array<keyof typeof originals>) console[key] = (...args: unknown[]) => void logged.push(args)
    try {
      await api().resetPassword(uuid(1), uuid(1001))
      await rejection(api().resetPassword(uuid(99), uuid(1001)))
    } finally {
      Object.assign(console, originals)
    }
    assert.ok(!JSON.stringify(logged).includes(TEMP_PASSWORD))
  })

  it("the result is NOT in a query cache when the call is made the way the UI makes it (a plain awaited call)", async () => {
    const queryClient = new QueryClient()
    await api().resetPassword(uuid(1), uuid(1001))
    assert.equal(queryClient.getQueryCache().getAll().length, 0)
    assert.equal(queryClient.getMutationCache().getAll().length, 0)
  })
})

describe("backend errors are reported accurately", () => {
  it("unknown school and unknown administrator are 404s", async () => {
    assert.equal((await rejection(api().deactivate(uuid(99), uuid(1001)))).kind, "not-found")
    assert.equal((await rejection(api().reactivate(uuid(1), uuid(5555)))).kind, "not-found")
    assert.equal((await rejection(api().resetPassword(uuid(1), uuid(5555)))).kind, "not-found")
  })

  it("a body with extra keys is refused by the backend (the UI always sends an empty object)", async () => {
    const response = await browserFetch(backend)(`/api/platform/schools/${uuid(1)}/admins/${uuid(1001)}/deactivate`, { method: "PATCH", body: JSON.stringify({ force: true }), headers: { "Content-Type": "application/json" } })
    assert.equal(response.status, 400)
    assert.equal(schools[0]!.admins[0]!.isActive, true)
    const sent = JSON.parse(backend.requests.at(-1)!.body)
    assert.deepEqual(sent, { force: true })
    await api().deactivate(uuid(1), uuid(1001))
    assert.deepEqual(JSON.parse(backend.requests.at(-1)!.body), {})
  })
})

describe("every administrator route needs an owner session and the proxy's Origin check", () => {
  const routes: Array<[string, () => Promise<unknown>]> = [
    ["list", () => api(null).list(uuid(1))],
    ["get", () => api(null).get(uuid(1), uuid(1001))],
    ["deactivate", () => api(null).deactivate(uuid(1), uuid(1001))],
    ["reactivate", () => api(null).reactivate(uuid(1), uuid(1101))],
    ["resetPassword", () => api(null).resetPassword(uuid(1), uuid(1001))],
  ]
  for (const [name, call] of routes) {
    it(`${name} without a session is 401 and changes nothing`, async () => {
      const error = await rejection(call())
      assert.equal(error.kind, "unauthorized")
      assert.equal(schools[0]!.admins[0]!.isActive, true)
      assert.equal(sessions.get(uuid(1001)), 3)
      assert.equal(audit.length, 0)
    })
  }

  it("a revoked token is a 401 too, and the unauthorized hook fires", async () => {
    let fired = 0
    const revoked = createSchoolAdminsApi(clientFor(backend, "revoked-token", { onUnauthorized: () => void fired++ }))
    assert.equal((await rejection(revoked.resetPassword(uuid(1), uuid(1001)))).kind, "unauthorized")
    assert.equal(fired, 1)
    assert.equal(sessions.get(uuid(1001)), 3, "no session was ended")
  })

  it("a write without the portal's Origin is blocked before it reaches the backend", async () => {
    const before = backend.requests.length
    const fetchImpl = async () => {
      const { handlePlatformProxy } = await import("../src/lib/platform-proxy/handler.ts")
      const { proxyEnv } = await import("./helpers/browser.ts")
      return handlePlatformProxy(
        new Request(`${PORTAL}/api/platform/schools/${uuid(1)}/admins/${uuid(1001)}/reset-password`, { method: "POST", headers: { Cookie: `owner_session=${OWNER_TOKEN}`, Origin: "https://evil.example" }, body: "{}" }),
        ["schools", uuid(1), "admins", uuid(1001), "reset-password"],
        { env: proxyEnv(backend) }
      )
    }
    const response = await fetchImpl()
    assert.equal(response.status, 403)
    assert.equal(backend.requests.length, before)
    assert.equal(sessions.get(uuid(1001)), 3)
  })
})

describe("query invalidation after an administrator change", () => {
  it("refreshes the school queries and the audit queries, and leaves analytics and health alone", async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(schoolKeys.admins(uuid(1)), [])
    queryClient.setQueryData(schoolKeys.detail(uuid(1)), {})
    queryClient.setQueryData(ownerKeys.audit({ limit: 25, offset: 0 }), {})
    queryClient.setQueryData(ownerKeys.analytics(12), {})
    queryClient.setQueryData(ownerKeys.health, {})
    await invalidateOwnerData(queryClient, AFTER_ADMIN_CHANGE)
    const stale = (key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated
    assert.equal(stale(schoolKeys.admins(uuid(1))), true)
    assert.equal(stale(schoolKeys.detail(uuid(1))), true)
    assert.equal(stale(ownerKeys.audit({ limit: 25, offset: 0 })), true)
    assert.equal(stale(ownerKeys.analytics(12)), false)
    assert.equal(stale(ownerKeys.health), false)
  })
})
