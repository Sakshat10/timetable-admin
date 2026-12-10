import assert from "node:assert/strict"
import { after, before, beforeEach, describe, it } from "node:test"
import { ApiError } from "../src/lib/api/client.ts"
import { createAuditApi } from "../src/lib/api/audit.ts"
import {
  AUDIT_PAGE_SIZE,
  auditControlsToSearchParams,
  buildAuditParams,
  hasActiveAuditFilters,
  initialAuditControls,
  parseAuditControls,
  safeMetadataEntries,
  shortId,
  validateAuditControls,
  type AuditControls,
} from "../src/lib/audit/list-query.ts"
import { clientFor } from "./helpers/browser.ts"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"
import { healthyHealth, opsResponder, type MockAuditEvent } from "./helpers/ops-backend.ts"
import { school, uuid, type MockSchool } from "./helpers/schools-backend.ts"

const PORTAL = "http://localhost:3001"
let backend: MockBackend
let schools: MockSchool[]
let audit: MockAuditEvent[]
let failWith: { audit?: number }

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
const serve = () => backend.respond(opsResponder({ cookie: "owner_session", adminOrigin: PORTAL, schools, audit, health: healthyHealth(), sessions: new Map(), failWith }))
const event = (n: number, patch: Partial<MockAuditEvent> = {}): MockAuditEvent => ({
  id: uuid(5000 + n),
  action: "SCHOOL_CREATED",
  actorType: "PLATFORM_OWNER",
  actorId: uuid(1),
  targetType: "SCHOOL",
  targetId: uuid(1),
  schoolId: uuid(1),
  metadata: { schoolName: "Sentinel School 1" },
  createdAt: `2026-12-0${(n % 5) + 1}T10:00:00.000Z`,
  ...patch,
})
beforeEach(() => {
  schools = [school(1), school(2, { name: "Riverside High", code: "RIVER" })]
  audit = [
    event(1),
    event(2, { action: "SUBSCRIPTION_UPDATED", targetType: "SUBSCRIPTION", schoolId: uuid(2), targetId: uuid(2), createdAt: "2026-12-04T10:00:00.000Z" }),
    event(3, { action: "ADMIN_DEACTIVATED", targetType: "ADMIN", targetId: uuid(1001), createdAt: "2026-12-03T10:00:00.000Z" }),
    event(4, { actorType: "SYSTEM", actorId: null, createdAt: "2026-11-20T10:00:00.000Z" }),
  ]
  failWith = {}
  backend.requests.length = 0
  serve()
})

const api = (token: string | null = OWNER_TOKEN) => createAuditApi(clientFor(backend, token))
const rejection = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(() => undefined, (e: unknown) => e)
  assert.ok(error instanceof ApiError, "expected an ApiError")
  return error
}
const controls = (patch: Partial<AuditControls>): AuditControls => ({ ...initialAuditControls, ...patch })

describe("audit list", () => {
  it("returns events newest first with the backend's total, limit and offset", async () => {
    const result = await api().list({ limit: 25, offset: 0 })
    assert.equal(result.total, 4)
    assert.equal(result.limit, 25)
    assert.equal(result.offset, 0)
    assert.ok(result.items.every((e, i, all) => i === 0 || all[i - 1]!.createdAt >= e.createdAt))
  })

  it("joins the school name and code and the owner's name, and leaves them null when there is none", async () => {
    const { items } = await api().list({})
    const created = items.find((e) => e.action === "SCHOOL_CREATED" && e.actorType === "PLATFORM_OWNER")!
    assert.equal(created.schoolName, "Sentinel School 1")
    assert.equal(created.actorName, "Test Owner")
    const system = items.find((e) => e.actorType === "SYSTEM")!
    assert.equal(system.actorName, null)
    assert.equal(system.actorId, null)
  })

  it("filters by action, actorType, targetType, schoolId, targetId and actorId", async () => {
    assert.equal((await api().list({ action: "ADMIN_DEACTIVATED" })).total, 1)
    assert.equal((await api().list({ actorType: "SYSTEM" })).total, 1)
    assert.equal((await api().list({ targetType: "SUBSCRIPTION" })).total, 1)
    assert.equal((await api().list({ schoolId: uuid(2) })).total, 1)
    assert.equal((await api().list({ targetId: uuid(1001) })).total, 1)
    assert.equal((await api().list({ actorId: uuid(1) })).total, 3)
  })

  it("searches by school name or code, and an empty result is a valid result", async () => {
    assert.equal((await api().list({ search: "riverside" })).total, 1)
    assert.equal((await api().list({ search: "RIVER" })).total, 1)
    const none = await api().list({ search: "no such school" })
    assert.deepEqual(none, { items: [], total: 0, limit: 50, offset: 0 })
  })

  it("filters by date range (whole UTC days, inclusive)", async () => {
    assert.equal((await api().list({ from: "2026-12-04", to: "2026-12-04" })).total, 1)
    assert.equal((await api().list({ from: "2026-12-01" })).total, 3)
    assert.equal((await api().list({ to: "2026-11-30" })).total, 1)
  })

  it("pages with limit and offset, and reports a total beyond the page", async () => {
    const first = await api().list({ limit: 3, offset: 0 })
    const second = await api().list({ limit: 3, offset: 3 })
    assert.equal(first.items.length, 3)
    assert.equal(second.items.length, 1)
    assert.equal(second.total, 4)
    const ids = new Set([...first.items, ...second.items].map((e) => e.id))
    assert.equal(ids.size, 4)
    assert.equal((await api().list({ limit: 3, offset: 99 })).items.length, 0)
  })

  it("combines filters", async () => {
    const { total } = await api().list({ actorType: "PLATFORM_OWNER", schoolId: uuid(1), action: "SCHOOL_CREATED" })
    assert.equal(total, 1)
  })

  it("the backend's 400s are shown as validation errors with field messages", async () => {
    const bad = await rejection(api().list({ limit: 500 }))
    assert.equal(bad.kind, "validation")
    assert.ok(bad.fieldErrors.limit)
    const backwards = await rejection(api().list({ from: "2026-12-05", to: "2026-12-01" }))
    assert.ok(backwards.fieldErrors.to)
    const id = await rejection(api().list({ schoolId: "nope" }))
    assert.ok(id.fieldErrors.schoolId)
  })

  it("a reply without paging meta is an unexpected response", async () => {
    backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: [] } }))
    assert.equal((await rejection(api().list({}))).kind, "unexpected")
  })

  it("401 without a session, 401 with a revoked token, 500 as a server error", async () => {
    assert.equal((await rejection(api(null).list({}))).kind, "unauthorized")
    let fired = 0
    const revoked = createAuditApi(clientFor(backend, "revoked", { onUnauthorized: () => void fired++ }))
    assert.equal((await rejection(revoked.list({}))).kind, "unauthorized")
    assert.equal(fired, 1)
    failWith.audit = 500
    serve()
    assert.equal((await rejection(api().list({}))).kind, "server")
  })
})

describe("sensitive metadata", () => {
  it("the backend scrubs credential-looking keys, and the UI drops them again if one ever arrives", async () => {
    audit.push(event(9, { action: "ADMIN_PASSWORD_RESET", metadata: { adminEmail: "a@b.example", temporaryPassword: "SENTINEL-SECRET", passwordHash: "x", sessionToken: "y", note: "ok" } }))
    const { items } = await api().list({ limit: 200 })
    const row = items.find((e) => e.action === "ADMIN_PASSWORD_RESET")!
    assert.ok(!JSON.stringify(items).includes("SENTINEL-SECRET"), "scrubbed by the backend")
    assert.deepEqual(Object.keys(row.metadata!).sort(), ["adminEmail", "note"])
    // simulate an old row slipping through: the UI's own filter holds
    const slipped = safeMetadataEntries({ adminEmail: "a@b.example", temporaryPassword: "SENTINEL-SECRET", passwordHash: "x", sessionToken: "y", apiSecret: "z", cookie: "c", credentials: "d", Password: "e" })
    assert.deepEqual(slipped.map((e) => e.key), ["adminEmail"])
    assert.ok(!JSON.stringify(slipped).includes("SENTINEL-SECRET"))
  })

  it("shows primitives only, with readable labels and values; nested data is dropped, not stringified", () => {
    const entries = safeMetadataEntries({ previousEndDate: "2026-12-31", devicesSignedOut: 3, firstSignInChangeRequired: true, reason: null, nested: { a: 1 }, list: [1, 2] })
    assert.deepEqual(entries.map((e) => [e.label, e.value]), [
      ["Previous end date", "2026-12-31"],
      ["Devices signed out", "3"],
      ["First sign in change required", "Yes"],
      ["Reason", "—"],
    ])
  })

  it("null, undefined and non-object metadata give no entries", () => {
    assert.deepEqual(safeMetadataEntries(null), [])
    assert.deepEqual(safeMetadataEntries(undefined), [])
    assert.deepEqual(safeMetadataEntries([] as never), [])
  })
})

describe("filter state", () => {
  it("default controls send only paging", () => {
    assert.deepEqual(buildAuditParams(initialAuditControls), { limit: AUDIT_PAGE_SIZE, offset: 0 })
    assert.equal(hasActiveAuditFilters(initialAuditControls), false)
  })

  it("page 3 is offset 50; a bad page falls back to the first", () => {
    assert.equal(buildAuditParams(controls({ page: 3 })).offset, 2 * AUDIT_PAGE_SIZE)
    assert.equal(buildAuditParams(controls({ page: 0 })).offset, 0)
    assert.equal(buildAuditParams(controls({ page: 1.5 })).offset, 0)
  })

  it("sends only set, valid filters; trims search; lowercases ids; drops unknown enum values", () => {
    const params = buildAuditParams(controls({ search: "  Riverside  ", action: "ADMIN_DEACTIVATED", actorType: "NOPE", targetType: "ADMIN", schoolId: uuid(2).toUpperCase(), from: "2026-12-01", to: "2026-12-05" }))
    assert.deepEqual(params, { limit: 25, offset: 0, search: "Riverside", action: "ADMIN_DEACTIVATED", targetType: "ADMIN", schoolId: uuid(2), from: "2026-12-01", to: "2026-12-05" })
  })

  it("invalid ids and dates are explained and are not sent", () => {
    const bad = controls({ actorId: "abc", schoolId: "123", targetId: "x", from: "2026-02-30", to: "tomorrow" })
    const errors = validateAuditControls(bad)
    assert.deepEqual(Object.keys(errors).sort(), ["actorId", "from", "schoolId", "targetId", "to"])
    assert.deepEqual(buildAuditParams(bad), { limit: 25, offset: 0 })
    assert.match(validateAuditControls(controls({ from: "2026-12-05", to: "2026-12-01" })).to ?? "", /must not be before/)
  })

  it("search is capped at the backend's 100 characters", () => {
    assert.equal(buildAuditParams(controls({ search: "x".repeat(300) })).search?.length, 100)
  })

  it("URL round trip keeps the filters and the page, and the default view has a clean URL", () => {
    const state = controls({ search: "river", action: "SCHOOL_CREATED", schoolId: uuid(2), from: "2026-12-01", page: 4 })
    const url = auditControlsToSearchParams(state)
    assert.deepEqual(parseAuditControls(new URLSearchParams(url.toString())), state)
    assert.equal(auditControlsToSearchParams(initialAuditControls).toString(), "")
    assert.equal(hasActiveAuditFilters(state), true)
  })

  it("a hostile URL is not trusted: unknown values, long values and a bad page are dropped", () => {
    const parsed = parseAuditControls(new URLSearchParams({ action: "DROP_TABLE", actorType: "ROOT", targetType: "x", page: "-5", search: "y".repeat(500), schoolId: "z".repeat(500), from: "2026-12-01T00:00:00Z" }))
    assert.equal(parsed.action, "")
    assert.equal(parsed.actorType, "")
    assert.equal(parsed.targetType, "")
    assert.equal(parsed.page, 1)
    assert.equal(parsed.search.length, 100)
    assert.equal(parsed.schoolId.length, 40)
    assert.equal(parsed.from.length, 10)
    assert.equal(parseAuditControls(new URLSearchParams({ page: "99999999" })).page, 1)
  })

  it("shortId", () => assert.equal(shortId(uuid(1)), "00000000"))
})
