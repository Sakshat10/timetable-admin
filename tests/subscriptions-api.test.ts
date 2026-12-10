import assert from "node:assert/strict"
import { after, before, beforeEach, describe, it } from "node:test"
import { QueryClient } from "@tanstack/react-query"
import { ApiError } from "../src/lib/api/client.ts"
import { createSchoolsApi } from "../src/lib/api/schools.ts"
import { createSubscriptionsApi } from "../src/lib/api/subscriptions.ts"
import { buildListParams, initialControls } from "../src/lib/schools/list-query.ts"
import { AFTER_ADMIN_CHANGE, AFTER_SCHOOL_CHANGE, invalidateOwnerData, ownerKeys, schoolKeys } from "../src/lib/schools/query.ts"
import {
  buildUpdateRequest,
  describeChanges,
  extendedEndDate,
  makeExtendSchema,
  makeSubscriptionSchema,
  splitBackendErrors,
  subscriptionValuesOf,
  toCreateSubscriptionRequest,
  toExtendRequest,
  type ExtendFormValues,
  type SubscriptionFormValues,
} from "../src/lib/validations/platform-subscription.ts"
import { clientFor } from "./helpers/browser.ts"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"
import { healthyHealth, opsResponder, type MockAuditEvent } from "./helpers/ops-backend.ts"
import { school, uuid, type MockSchool } from "./helpers/schools-backend.ts"

const PORTAL = "http://localhost:3001"
let backend: MockBackend
let schools: MockSchool[]
let audit: MockAuditEvent[]

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
beforeEach(() => {
  schools = [
    school(1, { createdAt: "2026-06-01T00:00:00.000Z" }), // ACTIVE starter, ends 2099
    school(2, { createdAt: "2026-05-01T00:00:00.000Z", status: "SUSPENDED" }),
    school(3, { createdAt: "2026-04-01T00:00:00.000Z", subscription: null }),
    school(4, { createdAt: "2026-03-01T00:00:00.000Z", subscription: { plan: "growth", status: "EXPIRED", startDate: "2025-01-01", endDate: "2025-12-31" } }),
    school(5, { createdAt: "2026-02-01T00:00:00.000Z", subscription: { plan: "growth", status: "TRIAL", startDate: "2026-01-01", endDate: "2099-01-01" } }),
  ]
  audit = []
  backend.requests.length = 0
  backend.respond(opsResponder({ cookie: "owner_session", adminOrigin: PORTAL, schools, audit, health: healthyHealth(), sessions: new Map() }))
})

const api = (token: string | null = OWNER_TOKEN) => createSubscriptionsApi(clientFor(backend, token))
const rejection = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  )
  assert.ok(error instanceof ApiError, "expected an ApiError")
  return error
}

describe("viewing a subscription", () => {
  it("returns the plan, status and dates, the school's own status, and the backend's access verdict", async () => {
    const view = await api().get(uuid(1))
    assert.deepEqual(view, {
      schoolId: uuid(1),
      schoolStatus: "ACTIVE",
      subscription: { plan: "starter", status: "ACTIVE", startDate: "2026-01-01", endDate: "2099-12-31" },
      access: { allowed: true, code: null },
    })
  })

  it("reports a school with no subscription as null, not as an error and not as a made-up default", async () => {
    const view = await api().get(uuid(3))
    assert.equal(view.subscription, null)
    assert.deepEqual(view.access, { allowed: true, code: null })
  })

  it("keeps the school account and the subscription apart: a suspended school with an active subscription says so", async () => {
    const view = await api().get(uuid(2))
    assert.equal(view.schoolStatus, "SUSPENDED")
    assert.equal(view.subscription?.status, "ACTIVE")
    assert.deepEqual(view.access, { allowed: false, code: "SCHOOL_SUSPENDED" })
  })

  it("handles every subscription status the backend has", async () => {
    for (const status of ["TRIAL", "ACTIVE", "EXPIRED", "CANCELLED", "SUSPENDED"]) {
      schools[0]!.subscription = { plan: "p", status, startDate: "2026-01-01", endDate: "2099-01-01" }
      assert.equal((await api().get(uuid(1))).subscription?.status, status)
    }
  })

  it("a reply with a status this console does not know is an unexpected response, never half-trusted", async () => {
    schools[0]!.subscription = { plan: "p", status: "PAUSED", startDate: "2026-01-01", endDate: "2099-01-01" }
    const error = await rejection(api().get(uuid(1)))
    assert.equal(error.kind, "unexpected")
    assert.equal(error.code, "RESPONSE_SHAPE")
  })
})

describe("creating a subscription", () => {
  const body = { plan: "growth", status: "TRIAL", startDate: "2026-12-06", endDate: "2027-01-05" } as const

  it("creates one for a school that has none and returns it with the access verdict (201)", async () => {
    const { message, result } = await api().create(uuid(3), body)
    assert.equal(message, "Subscription created")
    assert.deepEqual(result.subscription, { plan: "growth", status: "TRIAL", startDate: "2026-12-06", endDate: "2027-01-05" })
    assert.equal(result.schoolStatus, "ACTIVE")
    assert.equal(schools[2]!.subscription?.plan, "growth")
    assert.equal(backend.requests.at(-1)?.method, "POST")
  })

  it("a second subscription is refused as a conflict with the backend's own code", async () => {
    const error = await rejection(api().create(uuid(1), body))
    assert.equal(error.kind, "conflict")
    assert.equal(error.code, "SUBSCRIPTION_EXISTS")
    assert.equal(schools[0]!.subscription?.plan, "starter", "the existing subscription is untouched")
  })

  it("refuses an end date before the start, an end date in the past, and a bad date, with field errors", async () => {
    const before = await rejection(api().create(uuid(3), { ...body, endDate: "2026-12-01" }))
    assert.equal(before.kind, "validation")
    assert.match(before.fieldErrors.endDate?.[0] ?? "", /must not be before startDate/)
    const past = await rejection(api().create(uuid(3), { ...body, startDate: "2025-01-01", endDate: "2025-06-01" }))
    assert.match(past.fieldErrors.endDate?.[0] ?? "", /already in the past/)
    const fake = await rejection(api().create(uuid(3), { ...body, startDate: "2026-02-30" }))
    assert.match(fake.fieldErrors.startDate?.[0] ?? "", /startDate must be a date/)
    assert.equal(schools[2]!.subscription, null, "nothing was created")
  })

  it("refuses a status that is not allowed at creation (EXPIRED), a bad plan and unknown fields", async () => {
    const status = await rejection(api().create(uuid(3), { ...body, status: "EXPIRED" as unknown as "TRIAL" }))
    assert.ok(status.fieldErrors.status)
    const plan = await rejection(api().create(uuid(3), { ...body, plan: "has spaces!" }))
    assert.ok(plan.fieldErrors.plan)
    const extra = await rejection(api().create(uuid(3), { ...body, price: 100 } as never))
    assert.ok(extra.fieldErrors.price, "a price field is refused: no pricing exists")
  })

  it("an unknown school is a 404 and a malformed id never reaches the network", async () => {
    assert.equal((await rejection(api().create(uuid(99), body))).kind, "not-found")
    const before = backend.requests.length
    await assert.rejects(api().get("not-a-uuid"), /UUID/)
    assert.equal(backend.requests.length, before)
  })
})

describe("updating a subscription", () => {
  it("changes plan, status and dates, and says which fields changed", async () => {
    const { message, result } = await api().update(uuid(1), { plan: "growth", status: "TRIAL", endDate: "2100-06-30" })
    assert.equal(message, "Subscription updated")
    assert.deepEqual(result.changedFields, ["plan", "status", "endDate"])
    assert.deepEqual(result.subscription, { plan: "growth", status: "TRIAL", startDate: "2026-01-01", endDate: "2100-06-30" })
  })

  it("accepts every status, including the ones that refuse the school", async () => {
    for (const status of ["EXPIRED", "CANCELLED", "SUSPENDED", "TRIAL", "ACTIVE"] as const) {
      schools[0]!.subscription = { plan: "p", status: "ACTIVE", startDate: "2026-01-01", endDate: "2099-01-01" }
      if (status === "ACTIVE") schools[0]!.subscription.status = "TRIAL"
      const { result } = await api().update(uuid(1), { status })
      assert.equal(result.subscription?.status, status)
      assert.equal(result.access.allowed, status === "TRIAL" || status === "ACTIVE")
    }
  })

  it("never changes the school's own status, in either direction", async () => {
    await api().update(uuid(2), { status: "ACTIVE", endDate: "2100-01-01" })
    assert.equal(schools[1]!.status, "SUSPENDED", "updating a subscription does not reactivate a suspended school")
    await api().update(uuid(1), { status: "CANCELLED" })
    assert.equal(schools[0]!.status, "ACTIVE", "cancelling a subscription does not suspend the school")
  })

  it("a request that changes nothing is a 409 with code NO_CHANGE, and writes no audit event", async () => {
    const error = await rejection(api().update(uuid(1), { plan: "starter", status: "ACTIVE" }))
    assert.equal(error.kind, "conflict")
    assert.equal(error.code, "NO_CHANGE")
    assert.equal(error.message, "The subscription already has these values")
    assert.equal(audit.length, 0)
  })

  it("refuses an unsupported status, an end before the start (against the stored start), an empty body and a school with no subscription", async () => {
    assert.ok((await rejection(api().update(uuid(1), { status: "PAUSED" as unknown as "ACTIVE" }))).fieldErrors.status)
    const order = await rejection(api().update(uuid(1), { endDate: "2025-12-31" }))
    assert.match(order.fieldErrors.endDate?.[0] ?? "", /must not be before startDate/)
    const empty = await rejection(api().update(uuid(1), {}))
    assert.match(empty.fieldErrors[""]?.[0] ?? "", /Provide at least one of/)
    const missing = await rejection(api().update(uuid(3), { plan: "growth" }))
    assert.equal(missing.kind, "not-found")
    assert.equal(missing.code, "SUBSCRIPTION_NOT_FOUND")
  })
})

describe("extending a subscription", () => {
  it("adds days to the CURRENT end date, not to today", async () => {
    schools[0]!.subscription = { plan: "starter", status: "ACTIVE", startDate: "2026-01-01", endDate: "2026-12-31" }
    const { message, result } = await api().extend(uuid(1), { days: 30 })
    assert.equal(message, "Subscription extended")
    assert.equal(result.subscription?.endDate, "2027-01-30")
    assert.deepEqual(backend.requests.at(-1) && JSON.parse(backend.requests.at(-1)!.body), { days: 30 })
  })

  it("moves the end date to a given later date", async () => {
    const { result } = await api().extend(uuid(5), { endDate: "2100-01-01" })
    assert.equal(result.subscription?.endDate, "2100-01-01")
  })

  it("does NOT change the stored status: an expired subscription stays expired and the school stays refused", async () => {
    const { result } = await api().extend(uuid(4), { days: 400 })
    assert.equal(result.subscription?.status, "EXPIRED")
    assert.equal(result.subscription?.endDate, "2027-02-04")
    assert.deepEqual(result.access, { allowed: false, code: "SUBSCRIPTION_EXPIRED" })
  })

  it("does not touch the school account", async () => {
    await api().extend(uuid(2), { days: 5 })
    assert.equal(schools[1]!.status, "SUSPENDED")
  })

  it("requires exactly one of endDate or days", async () => {
    for (const body of [{}, { days: 5, endDate: "2100-01-01" }]) {
      const error = await rejection(api().extend(uuid(1), body as never))
      assert.equal(error.kind, "validation")
      assert.match(error.fieldErrors[""]?.[0] ?? "", /exactly one of endDate or days/)
    }
  })

  it("refuses invalid days and a date that is not later than the current end", async () => {
    for (const days of [0, -1, 3661, 1.5]) {
      assert.ok((await rejection(api().extend(uuid(1), { days }))).fieldErrors.days, `days ${days}`)
    }
    const earlier = await rejection(api().extend(uuid(1), { endDate: "2026-01-01" }))
    assert.match(earlier.fieldErrors.endDate?.[0] ?? "", /must be later than the current end date \(2099-12-31\)/)
    const same = await rejection(api().extend(uuid(1), { endDate: "2099-12-31" }))
    assert.ok(same.fieldErrors.endDate)
  })

  it("a school with no subscription cannot be extended", async () => {
    const error = await rejection(api().extend(uuid(3), { days: 5 }))
    assert.equal(error.code, "SUBSCRIPTION_NOT_FOUND")
  })
})

describe("the subscriptions list (derived from the schools API, no invented endpoint)", () => {
  const list = (controls: Partial<typeof initialControls>) => createSchoolsApi(clientFor(backend)).list(buildListParams({ ...initialControls, ...controls }))

  it("filters by every supported subscription status, and NONE for schools without one", async () => {
    assert.deepEqual((await list({ subscriptionStatus: "TRIAL" })).items.map((s) => s.name), ["Sentinel School 5"])
    assert.deepEqual((await list({ subscriptionStatus: "EXPIRED" })).items.map((s) => s.name), ["Sentinel School 4"])
    assert.deepEqual((await list({ subscriptionStatus: "NONE" })).items.map((s) => s.name), ["Sentinel School 3"])
    assert.equal((await list({ subscriptionStatus: "ACTIVE" })).total, 2)
    assert.equal((await list({ subscriptionStatus: "CANCELLED" })).total, 0)
  })

  it("searches by school name or code and pages with the backend's meta", async () => {
    assert.deepEqual((await list({ search: "sent-4" })).items.map((s) => s.code), ["SENT-4"])
    const page = await createSchoolsApi(clientFor(backend)).list({ limit: 2, offset: 2 })
    assert.equal(page.total, 5)
    assert.equal(page.items.length, 2)
  })

  it("shows each school's subscription exactly as stored, including 'none'", async () => {
    const all = await list({})
    assert.equal(all.items.find((s) => s.code === "SENT-3")?.subscription, null)
    assert.equal(all.items.find((s) => s.code === "SENT-4")?.subscription?.status, "EXPIRED")
  })
})

describe("every subscription route needs an owner session", () => {
  for (const [label, token] of [["no cookie", null], ["a revoked token", "f".repeat(64)]] as const) {
    it(`${label}: 401 on read and write, nothing changed, no data in the error`, async () => {
      const unauth = api(token)
      const calls = [unauth.get(uuid(1)), unauth.create(uuid(3), { plan: "p", startDate: "2026-12-06", endDate: "2027-12-06" }), unauth.update(uuid(1), { plan: "x" }), unauth.extend(uuid(1), { days: 1 })]
      for (const call of calls) {
        const error = await rejection(call)
        assert.equal(error.kind, "unauthorized")
        assert.ok(!JSON.stringify(error, Object.getOwnPropertyNames(error)).includes("Sentinel"))
      }
      assert.equal(schools[0]!.subscription?.plan, "starter")
      assert.equal(schools[2]!.subscription, null)
    })
  }

  it("a write without the portal's Origin never reaches the backend", async () => {
    const { handlePlatformProxy } = await import("../src/lib/platform-proxy/handler.ts")
    const headers = new Headers({ Cookie: `owner_session=${OWNER_TOKEN}`, Origin: "https://evil.example", "Content-Type": "application/json" })
    const reply = await handlePlatformProxy(new Request(`${PORTAL}/api/platform/schools/${uuid(1)}/subscription`, { method: "PATCH", headers, body: JSON.stringify({ plan: "x" }) }), ["schools", uuid(1), "subscription"], {
      env: { NODE_ENV: "test", PLATFORM_API_URL: backend.origin, PLATFORM_ADMIN_URL: PORTAL },
    })
    assert.equal(reply.status, 403)
    assert.equal(backend.requests.length, 0)
  })
})

describe("query invalidation after a change", () => {
  const seed = (queryClient: QueryClient) => {
    const keys = {
      list: schoolKeys.list({ limit: 20, offset: 0 }),
      detail: schoolKeys.detail(uuid(1)),
      subscription: schoolKeys.subscription(uuid(1)),
      admins: schoolKeys.admins(uuid(1)),
      analytics: ownerKeys.analytics(12),
      audit: ownerKeys.audit({ limit: 25, offset: 0 }),
      health: ownerKeys.health,
    }
    for (const key of Object.values(keys)) queryClient.setQueryData(key, { seeded: true })
    return keys
  }
  const stale = (queryClient: QueryClient, key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated === true

  it("a school or subscription change refreshes the school, subscription, administrator, analytics and audit data, and leaves health alone", async () => {
    const queryClient = new QueryClient()
    const keys = seed(queryClient)
    await invalidateOwnerData(queryClient, AFTER_SCHOOL_CHANGE)
    for (const name of ["list", "detail", "subscription", "admins", "analytics", "audit"] as const) assert.ok(stale(queryClient, keys[name]), `${name} should be refreshed`)
    assert.ok(!stale(queryClient, keys.health), "health is not affected by a subscription change")
    queryClient.clear()
  })

  it("an administrator change refreshes the school data and audit, but not platform analytics", async () => {
    const queryClient = new QueryClient()
    const keys = seed(queryClient)
    await invalidateOwnerData(queryClient, AFTER_ADMIN_CHANGE)
    for (const name of ["list", "detail", "admins", "audit"] as const) assert.ok(stale(queryClient, keys[name]), `${name} should be refreshed`)
    assert.ok(!stale(queryClient, keys.analytics))
    queryClient.clear()
  })
})

describe("the subscription form rules", () => {
  const today = "2026-12-06"
  const valid: SubscriptionFormValues = { plan: "growth", status: "TRIAL", startDate: "2026-12-06", endDate: "2027-01-05" }
  const issues = (mode: "create" | "update", values: Record<string, unknown>) => {
    const result = makeSubscriptionSchema(mode, today).safeParse(values)
    return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
  }

  it("accepts a valid subscription and normalises it for the backend", () => {
    assert.deepEqual(issues("create", { ...valid }), [])
    assert.deepEqual(toCreateSubscriptionRequest({ ...valid, plan: " growth " }), { plan: "growth", status: "TRIAL", startDate: "2026-12-06", endDate: "2027-01-05" })
  })

  it("create allows only Trial and Active; update allows all five", () => {
    assert.ok(issues("create", { ...valid, status: "CANCELLED" }).some((m) => m.startsWith("status")))
    for (const status of ["TRIAL", "ACTIVE", "EXPIRED", "CANCELLED", "SUSPENDED"]) assert.deepEqual(issues("update", { ...valid, status }), [])
  })

  it("rejects bad plans, fake dates and an end before the start", () => {
    assert.ok(issues("create", { ...valid, plan: "no spaces" }).some((m) => m.startsWith("plan")))
    assert.ok(issues("create", { ...valid, startDate: "2026-02-30" }).some((m) => m.startsWith("startDate")))
    assert.ok(issues("update", { ...valid, endDate: "2026-12-01" }).some((m) => m.startsWith("endDate")))
  })

  it("create refuses an end date in the past; update allows it (as the backend does)", () => {
    const past = { ...valid, startDate: "2025-01-01", endDate: "2025-06-01" }
    assert.ok(issues("create", past).some((m) => /past/.test(m)))
    assert.deepEqual(issues("update", past), [])
  })

  it("sends only the fields that changed, and nothing when nothing changed", () => {
    const current = { plan: "starter", status: "ACTIVE", startDate: "2026-01-01", endDate: "2099-12-31" } as const
    const same = subscriptionValuesOf(current)
    assert.deepEqual(buildUpdateRequest(current, same), {})
    assert.deepEqual(buildUpdateRequest(current, { ...same, plan: " growth ", endDate: "2100-01-01" }), { plan: "growth", endDate: "2100-01-01" })
    assert.deepEqual(buildUpdateRequest(current, { ...same, status: "SUSPENDED" }), { status: "SUSPENDED" })
  })

  it("describes the change for the confirmation step, in a fixed order, from the stored values", () => {
    const current = { plan: "starter", status: "ACTIVE", startDate: "2026-01-01", endDate: "2099-12-31" } as const
    const changes = describeChanges(current, { endDate: "2100-01-01", plan: "growth" })
    assert.deepEqual(changes.map((c) => [c.label, c.from, c.to]), [["Plan", "starter", "growth"], ["End date", "2099-12-31", "2100-01-01"]])
  })

  describe("extension", () => {
    const end = "2026-12-31"
    const check = (values: ExtendFormValues) => {
      const result = makeExtendSchema(end).safeParse(values)
      return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`)
    }
    it("by days: whole days from 1 to 3660", () => {
      assert.deepEqual(check({ mode: "days", days: "30", endDate: "" }), [])
      for (const days of ["", "0", "-3", "1.5", "abc", "3661"]) assert.equal(check({ mode: "days", days, endDate: "" }).length, 1, `days "${days}"`)
      assert.deepEqual(toExtendRequest({ mode: "days", days: " 30 ", endDate: "2099-01-01" }), { days: 30 })
    })
    it("by date: a real date later than the current end date", () => {
      assert.deepEqual(check({ mode: "date", endDate: "2027-01-01", days: "" }), [])
      assert.equal(check({ mode: "date", endDate: "2026-12-31", days: "" }).length, 1)
      assert.equal(check({ mode: "date", endDate: "2026-02-30", days: "" }).length, 1)
      assert.equal(check({ mode: "date", endDate: "", days: "" }).length, 1)
      assert.deepEqual(toExtendRequest({ mode: "date", endDate: "2027-01-01", days: "30" }), { endDate: "2027-01-01" })
    })
    it("previews the new end date the way the backend computes it", () => {
      assert.equal(extendedEndDate(end, { mode: "days", days: "30", endDate: "" }), "2027-01-30")
      assert.equal(extendedEndDate(end, { mode: "date", endDate: "2027-05-05", days: "" }), "2027-05-05")
    })
  })

  it("splits backend errors into field errors and general ones", () => {
    const split = splitBackendErrors({ endDate: ["bad end"], "": ["Provide exactly one of endDate or days"], other: ["x"] }, ["endDate", "days"] as const)
    assert.deepEqual(split.fields, { endDate: "bad end" })
    assert.equal(split.general, "Provide exactly one of endDate or days x")
    assert.equal(splitBackendErrors({}, ["days"] as const).general, undefined)
  })
})
