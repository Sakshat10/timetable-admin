import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { ApiError } from "../src/lib/api/client.ts"
import { PAGE_SIZE, SEARCH_MAX_LENGTH, buildListParams, hasActiveFilters, initialControls, outOfRangePage, summarisePage } from "../src/lib/schools/list-query.ts"
import { accessCodeExplanation, accessCodeLabel, adminPasswordState, auditActionLabel, auditActorLabel, describeApiError, schoolTypeLabel } from "../src/lib/schools/labels.ts"
import { schoolKeys, shouldRetryOwnerQuery } from "../src/lib/schools/query.ts"
import { addDaysUtc, todayUtcIso } from "../src/lib/schools/dates.ts"
import { backendFieldErrors, isRealCalendarDate, makeCreateSchoolSchema, toCreateSchoolRequest, type CreateSchoolFormValues } from "../src/lib/validations/platform-school.ts"

describe("list query building", () => {
  it("starts with no filters and the first page", () => {
    assert.deepEqual(buildListParams(initialControls), { limit: PAGE_SIZE, offset: 0 })
    assert.equal(hasActiveFilters(initialControls), false)
  })

  it("sends search, status and subscription filters, trimmed, and omits 'all'", () => {
    const params = buildListParams({ search: "  green  ", status: "SUSPENDED", subscriptionStatus: "NONE", page: 1 })
    assert.deepEqual(params, { search: "green", status: "SUSPENDED", subscriptionStatus: "NONE", limit: PAGE_SIZE, offset: 0 })
    assert.equal(hasActiveFilters({ search: "", status: "all", subscriptionStatus: "TRIAL", page: 1 }), true)
  })

  it("drops a blank search and any value the backend would refuse, instead of sending it", () => {
    assert.deepEqual(buildListParams({ search: "   ", status: "pending-setup", subscriptionStatus: "paid", page: 1 }), { limit: PAGE_SIZE, offset: 0 })
  })

  it("never sends a search longer than the backend accepts", () => {
    const params = buildListParams({ ...initialControls, search: "x".repeat(500) })
    assert.equal(params.search?.length, SEARCH_MAX_LENGTH)
  })

  it("turns the page number into the backend's offset, and ignores a bad page", () => {
    assert.equal(buildListParams({ ...initialControls, page: 3 }).offset, 2 * PAGE_SIZE)
    for (const page of [0, -2, 1.5, Number.NaN]) assert.equal(buildListParams({ ...initialControls, page }).offset, 0)
  })

  it("uses the filters the backend supports and no others (no plan, no 'pending setup')", () => {
    const keys = Object.keys(buildListParams({ search: "a", status: "ACTIVE", subscriptionStatus: "ACTIVE", page: 2 })).sort()
    assert.deepEqual(keys, ["limit", "offset", "search", "status", "subscriptionStatus"])
  })
})

describe("paging from the backend's meta", () => {
  it("summarises a middle page", () => {
    assert.deepEqual(summarisePage({ total: 45, limit: 20, offset: 20 }, 20), { from: 21, to: 40, total: 45, page: 2, pageCount: 3 })
  })
  it("summarises the last, short page and an empty result", () => {
    assert.deepEqual(summarisePage({ total: 45, limit: 20, offset: 40 }, 5), { from: 41, to: 45, total: 45, page: 3, pageCount: 3 })
    assert.deepEqual(summarisePage({ total: 0, limit: 20, offset: 0 }, 0), { from: 0, to: 0, total: 0, page: 1, pageCount: 1 })
  })
  it("finds the last real page when the requested one is past the end, and leaves a fine page alone", () => {
    assert.equal(outOfRangePage({ total: 45, limit: 20, offset: 100 }, 0), 3)
    assert.equal(outOfRangePage({ total: 45, limit: 20, offset: 20 }, 20), null)
    assert.equal(outOfRangePage({ total: 0, limit: 20, offset: 0 }, 0), null)
    assert.equal(outOfRangePage({ total: 0, limit: 20, offset: 40 }, 0), null, "an empty result is empty, not out of range")
  })
})

describe("labels show backend values faithfully", () => {
  it("maps known values and humanises unknown ones instead of hiding them", () => {
    assert.equal(schoolTypeLabel("CUSTOM"), "Other")
    assert.equal(schoolTypeLabel("MONTESSORI"), "Montessori")
    assert.equal(accessCodeLabel("SUBSCRIPTION_EXPIRED"), "Subscription expired")
    assert.equal(accessCodeLabel("SOMETHING_NEW"), "Something new")
    assert.equal(accessCodeLabel(null), "Access refused")
    assert.match(accessCodeExplanation("SCHOOL_SUSPENDED"), /suspended/)
    assert.match(accessCodeExplanation("SOMETHING_NEW"), /SOMETHING_NEW/)
    assert.equal(auditActionLabel("SCHOOL_REACTIVATED"), "School reactivated")
    assert.equal(auditActionLabel("BRAND_NEW_ACTION"), "Brand new action")
    assert.equal(auditActorLabel("PLATFORM_OWNER"), "Platform owner")
  })

  it("reads the administrator's password state from the two backend fields", () => {
    assert.equal(adminPasswordState({ mustChangePassword: true, passwordChangedAt: null }), "must-change")
    assert.equal(adminPasswordState({ mustChangePassword: false, passwordChangedAt: "2026-02-01T00:00:00.000Z" }), "changed")
    assert.equal(adminPasswordState({ mustChangePassword: false, passwordChangedAt: null }), "none")
  })
})

describe("error descriptions", () => {
  const apiError = (kind: ConstructorParameters<typeof ApiError>[0]["kind"], message: string, extra: { retryAfterSeconds?: number } = {}) => new ApiError({ message, status: 0, kind, ...extra })

  it("shows the backend's own text for the refusals it explains", () => {
    for (const kind of ["validation", "forbidden", "not-found", "conflict"] as const) {
      const described = describeApiError(apiError(kind, "School code already exists"), "create the school")
      assert.equal(described.detail, "School code already exists")
      assert.equal(described.retryable, false)
    }
  })

  it("never shows backend text for a 5xx or an unexpected reply, and offers a retry", () => {
    for (const kind of ["server", "unexpected", "network"] as const) {
      const described = describeApiError(apiError(kind, "SQLSTATE 42P01 relation missing"), "load schools")
      assert.ok(!described.detail.includes("SQLSTATE"))
      assert.equal(described.retryable, true)
    }
  })

  it("explains a rate limit with the wait, and a lost session as not retryable", () => {
    assert.match(describeApiError(apiError("rate-limited", "x", { retryAfterSeconds: 30 }), "load").detail, /30 seconds/)
    assert.match(describeApiError(apiError("rate-limited", "x", { retryAfterSeconds: 600 }), "load").detail, /10 minutes/)
    assert.equal(describeApiError(apiError("unauthorized", "x"), "load").retryable, false)
    assert.equal(describeApiError(new Error("boom"), "load schools").retryable, true)
  })
})

describe("query keys and retry policy", () => {
  it("keys lists by their parameters and details by id, all under one prefix so one invalidation refreshes both", () => {
    assert.deepEqual(schoolKeys.list({ limit: 20, offset: 0 }).slice(0, 2), schoolKeys.all)
    assert.deepEqual(schoolKeys.detail("abc").slice(0, 2), schoolKeys.all)
    assert.notDeepEqual(schoolKeys.list({ limit: 20, offset: 0 }), schoolKeys.list({ limit: 20, offset: 20 }))
  })

  it("retries a lost connection or a 5xx once, and nothing else", () => {
    const err = (kind: string) => ({ kind })
    assert.equal(shouldRetryOwnerQuery(0, err("network")), true)
    assert.equal(shouldRetryOwnerQuery(0, err("server")), true)
    assert.equal(shouldRetryOwnerQuery(1, err("server")), false)
    for (const kind of ["not-found", "forbidden", "validation", "unauthorized", "conflict", "rate-limited", "unexpected"]) assert.equal(shouldRetryOwnerQuery(0, err(kind)), false, kind)
    assert.equal(shouldRetryOwnerQuery(0, new Error("x")), false)
  })
})

describe("create school validation (mirrors the backend contract)", () => {
  const TODAY = "2026-12-06"
  const schema = makeCreateSchoolSchema(TODAY)
  const valid = (patch: Partial<CreateSchoolFormValues> = {}): CreateSchoolFormValues => ({
    schoolName: "Greenfield High",
    shortCode: "GREENFIELD-HS",
    schoolType: "SECONDARY",
    adminName: "Asha Rao",
    adminEmail: "Asha@Greenfield.example",
    subscriptionPlan: "starter",
    subscriptionStatus: "TRIAL",
    subscriptionStartDate: "2026-12-06",
    subscriptionEndDate: "2027-01-05",
    ...patch,
  })
  const issues = (patch: Partial<CreateSchoolFormValues>) => {
    const result = schema.safeParse(valid(patch))
    // first message per field, which is what the form shows
    if (result.success) return {}
    const first: Record<string, string> = {}
    for (const issue of result.error.issues) first[issue.path.join(".")] ??= issue.message
    return first
  }

  it("accepts a valid school", () => {
    assert.equal(schema.safeParse(valid()).success, true)
  })

  it("requires the administrator's email", () => {
    assert.match(issues({ adminEmail: "" }).adminEmail ?? "", /required/)
    assert.match(issues({ adminEmail: "   " }).adminEmail ?? "", /required/)
    assert.match(issues({ adminEmail: "not-an-email" }).adminEmail ?? "", /valid email/)
  })

  it("accepts only the statuses the backend accepts at creation", () => {
    assert.equal(schema.safeParse(valid({ subscriptionStatus: "ACTIVE" })).success, true)
    for (const status of ["EXPIRED", "CANCELLED", "SUSPENDED", "trial", "", undefined]) {
      assert.ok(issues({ subscriptionStatus: status as never }).subscriptionStatus, String(status))
    }
  })

  it("rejects dates that do not exist, are out of order, or are already past", () => {
    assert.match(issues({ subscriptionStartDate: "2026-02-30" }).subscriptionStartDate ?? "", /not a real calendar date/)
    assert.match(issues({ subscriptionEndDate: "" }).subscriptionEndDate ?? "", /Choose/)
    assert.match(issues({ subscriptionEndDate: "2026-12-05" }).subscriptionEndDate ?? "", /before the start date/)
    assert.match(issues({ subscriptionStartDate: "2026-01-01", subscriptionEndDate: "2026-12-05" }).subscriptionEndDate ?? "", /already in the past/)
    assert.equal(schema.safeParse(valid({ subscriptionStartDate: "2026-12-06", subscriptionEndDate: "2026-12-06" })).success, true, "ending today is allowed (access lasts through that day)")
    assert.equal(isRealCalendarDate("2024-02-29"), true)
    assert.equal(isRealCalendarDate("2026-02-29"), false)
    assert.equal(isRealCalendarDate("2026-13-01"), false)
  })

  it("checks lengths and the code pattern like the backend", () => {
    assert.ok(issues({ schoolName: "" }).schoolName)
    assert.ok(issues({ schoolName: "x".repeat(201) }).schoolName)
    assert.ok(issues({ shortCode: "has space" }).shortCode)
    assert.ok(issues({ shortCode: "x".repeat(51) }).shortCode)
    assert.equal(schema.safeParse(valid({ shortCode: "lower_case-1" })).success, true, "the backend upper-cases before checking")
    assert.ok(issues({ subscriptionPlan: "bad plan!" }).subscriptionPlan)
    assert.ok(issues({ subscriptionPlan: "x".repeat(51) }).subscriptionPlan)
    assert.ok(issues({ schoolType: "UNIVERSITY" as never }).schoolType)
    assert.ok(issues({ adminName: " " }).adminName)
  })

  it("builds the backend request: its field names, trimmed, code upper-cased, e-mail lower-cased, and nothing extra", () => {
    const request = toCreateSchoolRequest(valid({ schoolName: "  Greenfield High  ", shortCode: " greenfield-hs ", adminEmail: " Asha@Greenfield.example " }))
    assert.deepEqual(request, {
      schoolName: "Greenfield High",
      shortCode: "GREENFIELD-HS",
      schoolType: "SECONDARY",
      adminName: "Asha Rao",
      adminEmail: "asha@greenfield.example",
      subscriptionPlan: "starter",
      subscriptionStatus: "TRIAL",
      subscriptionStartDate: "2026-12-06",
      subscriptionEndDate: "2027-01-05",
    })
  })

  it("attaches backend field errors only to fields of this form", () => {
    assert.deepEqual(backendFieldErrors({ shortCode: ["bad", "worse"], adminEmail: ["nope"], id: ["x"], "": ["general"] }), { shortCode: "bad", adminEmail: "nope" })
  })

  it("computes UTC dates for the form defaults", () => {
    assert.equal(todayUtcIso(new Date("2026-12-06T23:59:59Z")), "2026-12-06")
    assert.equal(addDaysUtc("2026-12-06", 14), "2026-12-20")
    assert.equal(addDaysUtc("2026-12-25", 14), "2027-01-08")
  })
})
