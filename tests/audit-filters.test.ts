import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { after, before, beforeEach, describe, it } from "node:test"
import { AUDIT_ACTIONS, AUDIT_ACTOR_TYPES, AUDIT_FILTERABLE_ACTIONS, AUDIT_FILTERABLE_TARGET_TYPES, AUDIT_HASHED_TARGET_ID, AUDIT_TARGET_TYPES, createAuditApi, type AuditListParams } from "../src/lib/api/audit.ts"
import { ApiError } from "../src/lib/api/client.ts"
import {
  auditControlsToSearchParams,
  buildAuditParams,
  initialAuditControls,
  parseAuditControls,
  validateAuditControls,
  type AuditControls,
} from "../src/lib/audit/list-query.ts"
import { auditActionLabel, auditTargetLabel } from "../src/lib/schools/labels.ts"
import { clientFor } from "./helpers/browser.ts"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"
import { healthyHealth, opsResponder, type MockAuditEvent } from "./helpers/ops-backend.ts"
import { school, uuid } from "./helpers/schools-backend.ts"

// The audit filters match the backend's GET /api/platform/audit-events contract (its listAuditEventsQuerySchema, platform-audit.query.ts): all 26 actions, five target
// types, and a targetId that is a UUID or exactly 32 lowercase hex characters. Nothing the backend would refuse is sent, and nothing it sends crashes the page.

// The backend's whole PlatformAuditAction enum, each with the targetType the backend WRITES for it. Written out so a change to the portal's list is a deliberate, reviewed one.
const BACKEND_EVENTS: readonly (readonly [action: string, targetType: string])[] = [
  ["SCHOOL_CREATED", "SCHOOL"],
  ["SCHOOL_ADMIN_CREATED", "ADMIN"],
  ["TEMP_CREDENTIALS_ISSUED", "ADMIN"],
  ["SUBSCRIPTION_INITIALIZED", "SUBSCRIPTION"],
  ["ADMIN_PASSWORD_CHANGED", "ADMIN"],
  ["SCHOOL_SUSPENDED", "SCHOOL"],
  ["SCHOOL_REACTIVATED", "SCHOOL"],
  ["SUBSCRIPTION_UPDATED", "SUBSCRIPTION"],
  ["SUBSCRIPTION_EXTENDED", "SUBSCRIPTION"],
  ["ADMIN_DEACTIVATED", "ADMIN"],
  ["ADMIN_REACTIVATED", "ADMIN"],
  ["ADMIN_PASSWORD_RESET", "ADMIN"],
  ["OWNER_LOGIN_SUCCEEDED", "OWNER"],
  ["OWNER_LOGIN_FAILED", "OWNER_LOGIN"], // a failed sign-in points at the attempted email (a hash), not at an owner
  ["OWNER_LOGOUT", "OWNER"],
  ["OWNER_CREATED", "OWNER"],
  ["OWNER_PASSWORD_CHANGED", "OWNER"],
  ["OWNER_PASSWORD_RECOVERED", "OWNER"],
  ["OWNER_DEACTIVATED", "OWNER"],
  ["OWNER_REACTIVATED", "OWNER"],
  ["OWNER_SESSIONS_REVOKED", "OWNER"],
  // school administrator self-registration (backend migration 20261211090000_add_registration_invitations)
  ["REGISTRATION_INVITATION_CREATED", "SCHOOL"],
  ["REGISTRATION_INVITATION_REVOKED", "SCHOOL"],
  ["REGISTRATION_INVITATION_REGENERATED", "SCHOOL"],
  ["SCHOOL_ADMIN_REGISTERED", "ADMIN"],
  ["SCHOOL_ADMIN_REGISTRATION_FAILED", "SCHOOL"],
]
const BACKEND_ACTIONS = BACKEND_EVENTS.map(([action]) => action)
const BACKEND_TARGET_TYPES = ["SCHOOL", "ADMIN", "SUBSCRIPTION", "OWNER", "OWNER_LOGIN"]
const OWNER_ACTIONS = BACKEND_ACTIONS.filter((action) => action.startsWith("OWNER_"))
const HASH = "0123456789abcdef0123456789abcdef" // what an OWNER_LOGIN event's targetId looks like: 32 lowercase hex

const PORTAL = "http://localhost:3001"
let backend: MockBackend
let audit: MockAuditEvent[]

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
const event = (n: number, patch: Partial<MockAuditEvent> = {}): MockAuditEvent => ({
  id: uuid(7000 + n),
  action: "SCHOOL_CREATED",
  actorType: "PLATFORM_OWNER",
  actorId: uuid(1),
  targetType: "SCHOOL",
  targetId: uuid(1),
  schoolId: uuid(1),
  metadata: null,
  // distinct, strictly decreasing instants so the newest-first order is stable
  createdAt: new Date(Date.UTC(2026, 11, 9, 12, 0, 0) - n * 60_000).toISOString(),
  ...patch,
})
beforeEach(() => {
  // one event per backend action, shaped like the backend writes it
  audit = BACKEND_EVENTS.map(([action, targetType], i) => {
    if (targetType === "OWNER_LOGIN") return event(i, { action, targetType, actorType: "SYSTEM", actorId: null, targetId: HASH, schoolId: null })
    if (targetType === "OWNER") return event(i, { action, targetType, targetId: uuid(9), schoolId: null })
    // a registration is by the new administrator; a refused one by the SYSTEM (no actor), as the backend writes them
    if (action === "SCHOOL_ADMIN_REGISTERED") return event(i, { action, targetType, actorType: "SCHOOL_ADMIN", actorId: uuid(1001), targetId: uuid(1001), schoolId: uuid(1) })
    if (action === "SCHOOL_ADMIN_REGISTRATION_FAILED") return event(i, { action, targetType, actorType: "SYSTEM", actorId: null, schoolId: uuid(1) })
    return event(i, { action, targetType, schoolId: uuid(1) })
  })
  backend.requests.length = 0
  backend.respond(opsResponder({ cookie: "owner_session", adminOrigin: PORTAL, schools: [school(1)], audit, health: healthyHealth(), sessions: new Map() }))
})

const api = () => createAuditApi(clientFor(backend, OWNER_TOKEN))
const controls = (patch: Partial<AuditControls>): AuditControls => ({ ...initialAuditControls, ...patch })
const lastQuery = () => new URL(backend.requests.at(-1)!.url, "http://x").searchParams
const refusal = async (promise: Promise<unknown>) => promise.then(() => undefined, (e: unknown) => e)

describe("the portal knows every backend audit action and target type", () => {
  it("lists exactly the backend's 26 actions, once each", () => {
    assert.equal(BACKEND_ACTIONS.length, 26)
    assert.deepEqual([...AUDIT_ACTIONS], BACKEND_ACTIONS)
    assert.equal(new Set(AUDIT_ACTIONS).size, 26)
  })

  it("lists exactly the backend's five target types", () => {
    assert.deepEqual([...AUDIT_TARGET_TYPES], BACKEND_TARGET_TYPES)
    assert.deepEqual([...new Set(BACKEND_EVENTS.map(([, type]) => type))].sort(), [...BACKEND_TARGET_TYPES].sort(), "every target type is used by some action")
  })

  it("has a written label for every action (none falls back to the humanised text) and all 26 are different", () => {
    assert.equal(new Set(AUDIT_ACTIONS.map(auditActionLabel)).size, 26, "two actions share a label")
    for (const action of AUDIT_ACTIONS) {
      const label = auditActionLabel(action)
      assert.ok(label !== "" && label !== action && !/_/.test(label), `${action} -> ${label}`)
    }
    assert.equal(auditActionLabel("OWNER_LOGIN_FAILED"), "Owner sign-in failed")
    assert.equal(auditActionLabel("OWNER_SESSIONS_REVOKED"), "Owner sessions revoked")
    // the original twelve keep the labels they always had
    assert.equal(auditActionLabel("SCHOOL_REACTIVATED"), "School reactivated")
    assert.equal(auditActionLabel("ADMIN_PASSWORD_CHANGED"), "Administrator changed their password")
    assert.equal(auditActionLabel("SCHOOL_ADMIN_REGISTERED"), "Administrator registered with a code")
    assert.equal(auditActionLabel("REGISTRATION_INVITATION_REVOKED"), "Registration code revoked")
  })

  it("has a written, distinct label for every target type; OWNER_LOGIN reads as an attempted sign-in, not an owner", () => {
    assert.equal(auditTargetLabel("SCHOOL"), "School")
    assert.equal(auditTargetLabel("ADMIN"), "Administrator")
    assert.equal(auditTargetLabel("SUBSCRIPTION"), "Subscription")
    assert.equal(auditTargetLabel("OWNER"), "Platform owner")
    assert.equal(auditTargetLabel("OWNER_LOGIN"), "Attempted owner sign-in")
    assert.equal(new Set(AUDIT_TARGET_TYPES.map(auditTargetLabel)).size, 5)
  })

  it("the actor types are unchanged", () => assert.deepEqual([...AUDIT_ACTOR_TYPES], ["PLATFORM_OWNER", "SCHOOL_ADMIN", "SYSTEM"]))

  it("every one of the 26 events comes through the API and parses, newest first, owner events with no school", async () => {
    const result = await api().list({ limit: 200 })
    assert.equal(result.total, 26)
    assert.deepEqual(new Set(result.items.map((e) => e.action)), new Set(BACKEND_ACTIONS))
    assert.ok(result.items.every((e, i, all) => i === 0 || all[i - 1]!.createdAt >= e.createdAt))
    for (const e of result.items.filter((item) => item.action.startsWith("OWNER_"))) {
      assert.equal(e.schoolId, null)
      assert.equal(e.schoolName, null)
    }
    const failed = result.items.find((e) => e.action === "OWNER_LOGIN_FAILED")!
    assert.deepEqual([failed.targetType, failed.targetId, failed.actorType, failed.actorId, failed.actorName], ["OWNER_LOGIN", HASH, "SYSTEM", null, null])
  })
})

describe("every action is selectable as a filter", () => {
  it("the filter offers all 26 actions and all five target types, and the Audit Logs page builds its choices from exactly those", () => {
    assert.deepEqual([...AUDIT_FILTERABLE_ACTIONS], BACKEND_ACTIONS)
    assert.deepEqual([...AUDIT_FILTERABLE_TARGET_TYPES], BACKEND_TARGET_TYPES)
    const page = readFileSync(join(import.meta.dirname, "../src/components/audit/audit-browser.tsx"), "utf8")
    assert.match(page, /withAll\("All events", AUDIT_FILTERABLE_ACTIONS, auditActionLabel\)/)
    assert.match(page, /withAll\("All targets", AUDIT_FILTERABLE_TARGET_TYPES, auditTargetLabel\)/)
  })

  for (const action of BACKEND_ACTIONS) {
    it(`filter by ${action}: the query carries it and the backend returns that event only`, async () => {
      const params = buildAuditParams(controls({ action }))
      assert.equal(params.action, action)
      const result = await api().list(params)
      assert.equal(lastQuery().get("action"), action)
      assert.equal(result.total, 1)
      assert.equal(result.items[0]!.action, action)
    })
  }

  it("OWNER_LOGIN_FAILED finds the failed sign-in, with its OWNER_LOGIN target and hashed id", async () => {
    const { items, total } = await api().list(buildAuditParams(controls({ action: "OWNER_LOGIN_FAILED" })))
    assert.equal(total, 1)
    assert.deepEqual([items[0]!.targetType, items[0]!.targetId], ["OWNER_LOGIN", HASH])
  })
})

describe("every target type is selectable as a filter, each on its own", () => {
  const expected: Record<string, number> = { SCHOOL: 7, ADMIN: 7, SUBSCRIPTION: 3, OWNER: 8, OWNER_LOGIN: 1 }
  for (const targetType of BACKEND_TARGET_TYPES) {
    it(`targetType=${targetType}: the query carries it and every event returned has that target (${expected[targetType]} of 26)`, async () => {
      const params = buildAuditParams(controls({ targetType }))
      assert.equal(params.targetType, targetType)
      const result = await api().list(params)
      assert.equal(lastQuery().get("targetType"), targetType)
      assert.equal(result.total, expected[targetType])
      assert.ok(result.items.every((e) => e.targetType === targetType))
    })
  }

  it("OWNER and OWNER_LOGIN are independent: failed sign-ins are NOT under OWNER, and no owner account event is under OWNER_LOGIN", async () => {
    const owner = await api().list(buildAuditParams(controls({ targetType: "OWNER" })))
    const login = await api().list(buildAuditParams(controls({ targetType: "OWNER_LOGIN" })))
    assert.ok(!owner.items.some((e) => e.action === "OWNER_LOGIN_FAILED"))
    assert.deepEqual(login.items.map((e) => e.action), ["OWNER_LOGIN_FAILED"])
    assert.equal(owner.total + login.total, OWNER_ACTIONS.length)
  })

  it("an action and a target type combine (AND), including the mismatched pair, which finds nothing", async () => {
    assert.equal((await api().list(buildAuditParams(controls({ action: "OWNER_LOGIN_FAILED", targetType: "OWNER_LOGIN" })))).total, 1)
    assert.equal((await api().list(buildAuditParams(controls({ action: "OWNER_LOGIN_FAILED", targetType: "OWNER" })))).total, 0)
    assert.equal((await api().list(buildAuditParams(controls({ action: "OWNER_LOGOUT", targetType: "OWNER" })))).total, 1)
  })
})

describe("target ids: a UUID or exactly 32 lowercase hex characters, nothing else", () => {
  const errorFor = (targetId: string) => validateAuditControls(controls({ targetId })).targetId

  it("accepts a UUID, in either case (it is sent lowercase), and a 32-character lowercase hex hash", () => {
    assert.equal(errorFor(uuid(9)), undefined)
    assert.equal(errorFor(uuid(9).toUpperCase()), undefined)
    assert.equal(errorFor(HASH), undefined)
    assert.equal(errorFor(`  ${HASH}  `), undefined, "surrounding spaces are trimmed")
    assert.equal(errorFor(""), undefined, "empty means no filter")
    assert.ok(AUDIT_HASHED_TARGET_ID.test("f".repeat(32)) && AUDIT_HASHED_TARGET_ID.test("0".repeat(32)))
  })

  it("sends the id exactly: a UUID lowercased, a hash unchanged", () => {
    assert.equal(buildAuditParams(controls({ targetId: uuid(9).toUpperCase() })).targetId, uuid(9))
    assert.equal(buildAuditParams(controls({ targetId: ` ${HASH} ` })).targetId, HASH)
  })

  const invalid: [string, string][] = [
    ["31 hex characters", "a".repeat(31)],
    ["33 hex characters", "a".repeat(33)],
    ["32 characters with one non-hex letter", `${"a".repeat(31)}g`],
    ["32 UPPERCASE hex characters (the backend only takes lowercase)", "A".repeat(32)],
    ["32 hex characters with mixed case", `${"a".repeat(31)}A`],
    ["a hash with a space inside", `${"a".repeat(16)} ${"a".repeat(15)}`],
    ["a hash with a hyphen", `${"a".repeat(31)}-`],
    ["a hash prefixed with 0x", `0x${"a".repeat(30)}`],
    ["a UUID with a character missing", uuid(9).slice(0, -1)],
    ["a UUID with a character added", `${uuid(9)}a`],
    ["a UUID without hyphens plus a char", `${uuid(9).replaceAll("-", "")}a`],
    ["plain text", "abc"],
    ["an injection attempt", "' OR 1=1 --"],
    ["a path", "../../etc/passwd"],
    ["a script tag", "<script>alert(1)</script>"],
  ]
  for (const [name, value] of invalid) {
    it(`rejects ${name}: it is explained and NOT sent`, () => {
      assert.match(errorFor(value) ?? "", /UUID or a 32-character lowercase hex/)
      assert.equal("targetId" in buildAuditParams(controls({ targetId: value })), false)
    })
  }

  it("the hash form is for targetId ONLY: actorId and schoolId still take UUIDs and nothing else", () => {
    const errors = validateAuditControls(controls({ actorId: HASH, schoolId: HASH }))
    assert.ok(errors.actorId && errors.schoolId)
    assert.deepEqual(buildAuditParams(controls({ actorId: HASH, schoolId: HASH })), { limit: 25, offset: 0 })
  })

  it("filters the real shapes end to end: a UUID target finds the owner's events, a hash target finds the failed sign-in", async () => {
    const byOwner = await api().list(buildAuditParams(controls({ targetId: uuid(9) })))
    assert.equal(byOwner.total, 8)
    assert.equal(lastQuery().get("targetId"), uuid(9))
    const byHash = await api().list(buildAuditParams(controls({ targetType: "OWNER_LOGIN", targetId: HASH })))
    assert.equal(byHash.total, 1)
    assert.equal(byHash.items[0]!.action, "OWNER_LOGIN_FAILED")
    assert.equal(lastQuery().get("targetId"), HASH)
    assert.equal((await api().list(buildAuditParams(controls({ targetId: "f".repeat(32) })))).total, 0, "an unknown hash is an empty result, not an error")
  })
})

describe("the mock backend matches the real contract (so these tests mean something)", () => {
  it("accepts every valid value the backend accepts", async () => {
    for (const action of BACKEND_ACTIONS) await api().list({ action } as AuditListParams)
    for (const targetType of BACKEND_TARGET_TYPES) await api().list({ targetType } as AuditListParams)
    await api().list({ targetId: HASH })
    await api().list({ targetId: uuid(9) })
  })

  it("refuses what the backend refuses: unknown values, a malformed or uppercase hash, a hash as an actor or school id", async () => {
    const bad: AuditListParams[] = [
      { action: "NOPE" } as unknown as AuditListParams,
      { targetType: "PLANET" } as unknown as AuditListParams,
      { targetId: "A".repeat(32) },
      { targetId: "a".repeat(31) },
      { actorId: HASH },
      { schoolId: HASH },
    ]
    for (const params of bad) {
      const error = await refusal(api().list(params))
      assert.ok(error instanceof ApiError && error.kind === "validation", JSON.stringify(params))
    }
  })
})

describe("unknown and future values never crash the page", () => {
  it("an action and a target type the portal has never heard of are parsed and shown humanised", async () => {
    audit.push(event(99, { action: "BRAND_NEW_ACTION", targetType: "WIDGET", actorType: "ROBOT", schoolId: null }))
    const { items } = await api().list({ limit: 200 })
    const unknown = items.find((e) => e.action === "BRAND_NEW_ACTION")!
    assert.equal(unknown.targetType, "WIDGET")
    assert.equal(auditActionLabel(unknown.action), "Brand new action")
    assert.equal(auditTargetLabel(unknown.targetType), "Widget")
  })

  it("the label functions accept any string, including an empty one, without throwing", () => {
    for (const value of ["", "x", "lower_case", "WITH__DOUBLE", "123", "ÜBER_ACTION", "A".repeat(500)]) {
      assert.equal(typeof auditActionLabel(value), "string")
      assert.equal(typeof auditTargetLabel(value), "string")
    }
  })

  it("an unknown value in the URL or the controls is dropped, not sent", () => {
    const hostile = parseAuditControls(new URLSearchParams({ action: "BRAND_NEW_ACTION", targetType: "WIDGET" }))
    assert.equal(hostile.action, "")
    assert.equal(hostile.targetType, "")
    assert.deepEqual(buildAuditParams(controls({ action: "BRAND_NEW_ACTION", targetType: "WIDGET" })), { limit: 25, offset: 0 })
    // near misses are unknown too: wrong case, padded, a prefix of a real value
    for (const action of ["owner_logout", "OWNER_LOG", "OWNER"]) assert.equal(parseAuditControls(new URLSearchParams({ action })).action, "", action)
    assert.equal(parseAuditControls(new URLSearchParams({ action: "OWNER_LOGOUT " })).action, "OWNER_LOGOUT", "surrounding spaces are trimmed, as before")
    for (const targetType of ["owner", "OWNER_", "OWNERLOGIN"]) assert.equal(parseAuditControls(new URLSearchParams({ targetType })).targetType, "")
  })
})

describe("existing filter behaviour is unchanged", () => {
  it("combined filters, search, dates and paging still produce the same query parameters", async () => {
    const state = controls({ search: " school ", action: "SCHOOL_SUSPENDED", actorType: "PLATFORM_OWNER", targetType: "SCHOOL", schoolId: uuid(1).toUpperCase(), from: "2026-12-01", to: "2026-12-31", page: 3 })
    const params = buildAuditParams(state)
    assert.deepEqual(params, {
      limit: 25,
      offset: 50,
      search: "school",
      action: "SCHOOL_SUSPENDED",
      actorType: "PLATFORM_OWNER",
      targetType: "SCHOOL",
      schoolId: uuid(1),
      from: "2026-12-01",
      to: "2026-12-31",
    })
    await api().list(params)
    assert.deepEqual(Object.fromEntries(lastQuery()), { limit: "25", offset: "50", search: "school", action: "SCHOOL_SUSPENDED", actorType: "PLATFORM_OWNER", targetType: "SCHOOL", schoolId: uuid(1), from: "2026-12-01", to: "2026-12-31" })
  })

  it("actor filter and the default view are unchanged (a failed sign-in and a refused registration are by SYSTEM; a registration by the school administrator)", async () => {
    assert.equal((await api().list(buildAuditParams(controls({ actorType: "PLATFORM_OWNER" })))).total, 23)
    assert.equal((await api().list(buildAuditParams(controls({ actorType: "SYSTEM" })))).total, 2)
    assert.equal((await api().list(buildAuditParams(controls({ actorType: "SCHOOL_ADMIN" })))).total, 1)
    assert.deepEqual(buildAuditParams(initialAuditControls), { limit: 25, offset: 0 })
  })

  it("paging 25 at a time over the 26 events: a full page, then the last one; 10 at a time reaches every event", async () => {
    assert.equal((await api().list(buildAuditParams(controls({ page: 1 })))).items.length, 25)
    assert.equal((await api().list(buildAuditParams(controls({ page: 2 })))).items.length, 1)
    assert.equal((await api().list(buildAuditParams(controls({ page: 3 })))).items.length, 0)
    const seen = new Set<string>()
    for (const offset of [0, 10, 20]) for (const e of (await api().list({ limit: 10, offset })).items) seen.add(e.id)
    assert.equal(seen.size, 26)
  })

  it("search and date filters still work (search matches school events only: owner events have no school)", async () => {
    const found = await api().list(buildAuditParams(controls({ search: school(1).code })))
    assert.equal(found.total, 17)
    assert.ok(found.items.every((e) => !e.action.startsWith("OWNER_")))
    assert.equal((await api().list(buildAuditParams(controls({ from: "2026-12-09", to: "2026-12-09" })))).total, 26)
    assert.equal((await api().list(buildAuditParams(controls({ to: "2026-12-08" })))).total, 0)
  })

  it("every action, every target type and both id shapes survive a URL round trip; the default view has a clean URL", () => {
    for (const action of BACKEND_ACTIONS) {
      const state = controls({ action, page: 2 })
      assert.deepEqual(parseAuditControls(new URLSearchParams(auditControlsToSearchParams(state).toString())), state)
    }
    for (const targetType of BACKEND_TARGET_TYPES) {
      const state = controls({ targetType, targetId: targetType === "OWNER_LOGIN" ? HASH : uuid(9) })
      assert.deepEqual(parseAuditControls(new URLSearchParams(auditControlsToSearchParams(state).toString())), state)
    }
    assert.equal(auditControlsToSearchParams(initialAuditControls).toString(), "")
  })
})
