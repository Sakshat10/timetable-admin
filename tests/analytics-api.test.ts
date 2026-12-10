import assert from "node:assert/strict"
import { after, before, beforeEach, describe, it } from "node:test"
import { ApiError } from "../src/lib/api/client.ts"
import { ANALYTICS_MONTHS_DEFAULT, createAnalyticsApi, parseMonths } from "../src/lib/api/analytics.ts"
import { isEmptyPlatform, monthLabel, overviewMetrics, schoolStatusSlices, schoolsCreatedData, schoolsCreatedInRange, subscriptionCounts, subscriptionSlices } from "../src/lib/analytics/summary.ts"
import { browserFetch, clientFor } from "./helpers/browser.ts"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"
import { healthyHealth, opsResponder } from "./helpers/ops-backend.ts"
import { school, type MockSchool } from "./helpers/schools-backend.ts"

const PORTAL = "http://localhost:3001"
let backend: MockBackend
let schools: MockSchool[]
let failWith: { analytics?: number } = {}

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
beforeEach(() => {
  schools = [
    school(1, { createdAt: "2026-12-02T00:00:00.000Z" }),
    school(2, { createdAt: "2026-12-03T00:00:00.000Z", status: "SUSPENDED" }),
    school(3, { createdAt: "2026-10-01T00:00:00.000Z", subscription: null }),
    school(4, { createdAt: "2026-08-01T00:00:00.000Z", subscription: { plan: "growth", status: "EXPIRED", startDate: "2025-01-01", endDate: "2025-12-31" } }),
    // ACTIVE in storage, but its end date has passed: the backend counts it as expired
    school(5, { createdAt: "2026-08-20T00:00:00.000Z", subscription: { plan: "growth", status: "ACTIVE", startDate: "2025-01-01", endDate: "2026-06-30" } }),
    school(6, { createdAt: "2026-07-20T00:00:00.000Z", subscription: { plan: "growth", status: "TRIAL", startDate: "2026-01-01", endDate: "2099-01-01" } }),
  ]
  failWith = {}
  backend.requests.length = 0
  backend.respond(opsResponder({ cookie: "owner_session", adminOrigin: PORTAL, schools, audit: [], health: healthyHealth(), sessions: new Map(), failWith }))
})

const api = (token: string | null = OWNER_TOKEN) => createAnalyticsApi(clientFor(backend, token))
const rejection = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(() => undefined, (e: unknown) => e)
  assert.ok(error instanceof ApiError, "expected an ApiError")
  return error
}

describe("analytics mapping", () => {
  it("maps the backend's counts, timestamp and as-of date without computing anything extra", async () => {
    const data = await api().get(12)
    assert.equal(data.asOfDate, "2026-12-06")
    assert.equal(data.generatedAt, "2026-12-06T10:00:00.000Z")
    assert.deepEqual(overviewMetrics(data), { totalSchools: 6, activeSchools: 5, suspendedSchools: 1, trialSubscriptions: 1, activeSubscriptions: 2, expiredSubscriptions: 2 })
  })

  it("subscription counts are EFFECTIVE (the stored-ACTIVE school past its end date is expired) and add up to the school total", async () => {
    const data = await api().get(12)
    assert.equal(data.subscriptions.expired, 2)
    assert.equal(Object.values(data.subscriptions).reduce((a, b) => a + b, 0), data.schools.total)
  })

  it("returns one entry per month, oldest first, for the months asked", async () => {
    const data = await api().get(3)
    assert.deepEqual(data.schoolsCreatedByMonth.map((m) => m.month), ["2026-10", "2026-11", "2026-12"])
    assert.deepEqual(schoolsCreatedData(data).map((d) => [d.month, d.schools]), [["Oct 2026", 1], ["Nov 2026", 0], ["Dec 2026", 2]])
    assert.equal(schoolsCreatedInRange(data), 3)
  })

  it("defaults to 12 months and sends the months parameter", async () => {
    assert.equal((await api().get()).schoolsCreatedByMonth.length, ANALYTICS_MONTHS_DEFAULT)
    assert.match(backend.requests.at(-1)!.url, /months=12/)
  })

  it("chart slices leave out empty categories but the counts table lists all seven", async () => {
    const data = await api().get(12)
    assert.ok(subscriptionSlices(data).every((s) => s.value > 0))
    assert.equal(subscriptionSlices(data).reduce((a, s) => a + s.value, 0), 6)
    assert.deepEqual(subscriptionCounts(data).map((c) => c.key), ["active", "trial", "expired", "notStarted", "cancelled", "suspended", "none"])
    assert.deepEqual(schoolStatusSlices(data).map((s) => [s.key, s.value]), [["active", 5], ["suspended", 1]])
  })

  it("has no revenue, MRR, ARR, churn, growth or conversion figure anywhere in the mapped data", async () => {
    const text = JSON.stringify([await api().get(12), overviewMetrics(await api().get(12))])
    for (const word of ["revenue", "mrr", "arr", "churn", "growth", "conversion", "payment"]) assert.ok(!new RegExp(`"${word}`, "i").test(text), word)
  })

  it("monthLabel formats a UTC month and leaves anything else untouched", () => {
    assert.equal(monthLabel("2026-03"), "Mar 2026")
    assert.equal(monthLabel("2026-13"), "2026-13")
    assert.equal(monthLabel("oops"), "oops")
  })
})

describe("empty platform", () => {
  it("zero schools gives zero counts, empty months of zeros and isEmptyPlatform", async () => {
    schools.length = 0
    const data = await api().get(6)
    assert.equal(isEmptyPlatform(data), true)
    assert.equal(data.schoolsCreatedByMonth.length, 6)
    assert.equal(schoolsCreatedInRange(data), 0)
    assert.deepEqual(subscriptionSlices(data), [])
    assert.deepEqual(schoolStatusSlices(data), [])
  })
})

describe("month range", () => {
  it("accepts whole numbers 1 to 60", () => {
    for (const ok of [1, 12, 60, "24", " 7 "]) assert.notEqual(parseMonths(ok), null, String(ok))
    assert.equal(parseMonths("60"), 60)
  })
  it("rejects 0, 61, negatives, decimals, empty and text", () => {
    for (const bad of [0, 61, -1, 1.5, "", "  ", "abc", "1e1", "0x10", "12 months", "1000"]) assert.equal(parseMonths(bad), null, String(bad))
  })
  it("the client refuses an invalid range before any request", async () => {
    const count = backend.requests.length
    await assert.rejects(api().get(0), RangeError)
    await assert.rejects(api().get(61), RangeError)
    assert.equal(backend.requests.length, count)
  })
  it("the backend's own 400 for months outside 1 to 60 is shown as a validation error", async () => {
    const response = await browserFetch(backend)("/api/platform/analytics?months=61")
    assert.equal(response.status, 400)
    const zero = await browserFetch(backend)("/api/platform/analytics?months=0")
    assert.equal(zero.status, 400)
  })
})

describe("failures", () => {
  it("401 without a session", async () => {
    assert.equal((await rejection(api(null).get(12))).kind, "unauthorized")
  })
  it("401 with a revoked token fires the unauthorized hook", async () => {
    let fired = 0
    const revoked = createAnalyticsApi(clientFor(backend, "revoked", { onUnauthorized: () => void fired++ }))
    assert.equal((await rejection(revoked.get(12))).kind, "unauthorized")
    assert.equal(fired, 1)
  })
  it("a 500 is a server error, not data", async () => {
    failWith.analytics = 500
    backend.respond(opsResponder({ cookie: "owner_session", adminOrigin: PORTAL, schools, audit: [], health: healthyHealth(), sessions: new Map(), failWith }))
    assert.equal((await rejection(api().get(12))).kind, "server")
  })
  it("a malformed body is an unexpected response", async () => {
    backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: { schools: { total: "many" } } } }))
    assert.equal((await rejection(api().get(12))).kind, "unexpected")
  })
  it("an unreachable backend is reported by the proxy as a server error (502), never as data", async () => {
    const dead = await startMockBackend()
    const client = clientFor(dead)
    await dead.close()
    assert.equal((await rejection(createAnalyticsApi(client).get(12))).kind, "server")
  })
})
