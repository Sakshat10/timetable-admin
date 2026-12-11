// A stateful stand-in for the backend's Phase 3 owner routes, written from the backend's schema and service files (platform-subscription.*, platform-school-admin.*,
// platform-analytics, platform-audit.query, platform-health): the same envelope, strict objects, 400/401/403/404/409 behaviour, NO_CHANGE rules, session deletion and
// one-time temporary password. Everything else is delegated to the schools stand-in. Nothing talks to a database or a network.

import { OWNER_TOKEN, type Recorded, type Reply, type Responder } from "./mock-backend.ts"
import { TEMP_PASSWORD, schoolsResponder, type MockAdmin, type MockSchool } from "./schools-backend.ts"

export { TEMP_PASSWORD }

export interface MockAuditEvent {
  id: string
  action: string
  actorType: string
  actorId: string | null
  targetType: string
  targetId: string
  schoolId: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
}

export interface MockHealth {
  status: string
  checkedAt: string
  components: {
    backend: { status: string; detail: string; uptimeSeconds: number }
    database: { status: string; detail: string; latencyMs?: number }
    solver: { status: string; detail: string }
  }
}

export const healthyHealth = (): MockHealth => ({
  status: "healthy",
  checkedAt: "2026-12-06T10:00:00.000Z",
  components: {
    backend: { status: "healthy", detail: "The API process is running", uptimeSeconds: 93_784 },
    database: { status: "healthy", detail: "The database answers", latencyMs: 12 },
    solver: { status: "healthy", detail: "The solver installation is present" },
  },
})

export interface OpsBackendOptions {
  cookie: string
  adminOrigin: string
  schools: MockSchool[]
  audit: MockAuditEvent[]
  health: MockHealth
  /** Open sessions per administrator id; deactivation and password reset delete them and report the count. */
  sessions: Map<string, number>
  /** The UTC calendar date "today" (YYYY-MM-DD). */
  today?: string
  /** Set to make every analytics / audit / health call fail with this status (to test API errors). */
  failWith?: { analytics?: number; audit?: number; health?: number }
}

const json = (status: number, body: unknown, headers?: Record<string, string>): Reply => ({ status, body, ...(headers ? { headers } : {}) })
const failure = (status: number, message: string, extra: Record<string, unknown> = {}): Reply => json(status, { success: false, message, ...extra })
const ok = (message: string, data: unknown, extra: Record<string, unknown> = {}, status = 200, headers?: Record<string, string>): Reply => json(status, { success: true, message, data, ...extra }, headers)
const invalid = (errors: Record<string, string[]>): Reply => failure(400, "Validation failed", { errors })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PLAN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,49}$/
const STATUSES = ["TRIAL", "ACTIVE", "EXPIRED", "CANCELLED", "SUSPENDED"]
const FORBIDDEN_METADATA_KEY = /pass(word)?|secret|token|hash|credential|cookie|session/i
const DAY_MS = 86_400_000

const isRealDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v
const addDays = (iso: string, days: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

const accessOf = (s: MockSchool, today: string): { allowed: boolean; code: string | null } => {
  if (s.status === "SUSPENDED") return { allowed: false, code: "SCHOOL_SUSPENDED" }
  const sub = s.subscription
  if (!sub) return { allowed: true, code: null }
  if (sub.status === "CANCELLED") return { allowed: false, code: "SUBSCRIPTION_CANCELLED" }
  if (sub.status === "SUSPENDED") return { allowed: false, code: "SUBSCRIPTION_SUSPENDED" }
  if (sub.status === "EXPIRED" || sub.endDate < today) return { allowed: false, code: "SUBSCRIPTION_EXPIRED" }
  if (sub.startDate > today) return { allowed: false, code: "SUBSCRIPTION_NOT_STARTED" }
  return { allowed: true, code: null }
}

const parseBody = (raw: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Responds like the backend. The option arrays and maps are mutated exactly as the database would be. */
export function opsResponder(options: OpsBackendOptions): Responder {
  const inner = schoolsResponder({ cookie: options.cookie, adminOrigin: options.adminOrigin, schools: options.schools })
  const today = options.today ?? "2026-12-06"
  let eventSeq = 9000

  const record = (school: MockSchool, action: string, targetType: string, targetId: string, metadata: Record<string, unknown> | null, actorType = "PLATFORM_OWNER", actorId: string | null = "11111111-1111-4111-8111-111111111111") => {
    options.audit.push({ id: `00000000-0000-4000-8000-${String(++eventSeq).padStart(12, "0")}`, action, actorType, actorId, targetType, targetId, schoolId: school.id, metadata, createdAt: "2026-12-06T10:30:00.000Z" })
  }

  const subscriptionView = (s: MockSchool, extra: Record<string, unknown> = {}) => ({ schoolId: s.id, schoolStatus: s.status, subscription: s.subscription, access: accessOf(s, today), ...extra })

  return (request: Recorded): Reply => {
    const url = new URL(request.url, "http://backend.invalid")
    const parts = url.pathname.split("/").filter(Boolean).slice(2) // after api/platform
    const [first, id, sub, adminId, action] = parts
    const mine = first === "analytics" || first === "audit-events" || first === "health" || (first === "schools" && id !== undefined && (sub === "subscription" || sub === "admins"))
    if (!mine) return inner(request)
    // /schools/:id/subscription (GET) and /admins (GET list) are the same as the schools stand-in, but this one must also serve today's access verdict: handle here.

    const signedIn = String(request.headers.cookie ?? "").split(";").some((part) => part.trim() === `${options.cookie}=${OWNER_TOKEN}`)
    if (!signedIn) return failure(401, "Authentication required")
    const writes = request.method !== "GET"
    if (writes && request.headers.origin !== options.adminOrigin) return failure(403, "Request origin is not allowed")

    if (first === "analytics") return analytics(url.searchParams)
    if (first === "audit-events") return auditEvents(url.searchParams)
    if (first === "health") return options.failWith?.health ? failure(options.failWith.health, "Health check failed") : ok("Platform health", options.health, {}, 200, { "Cache-Control": "no-store" })

    // ---- /schools/:id/...
    if (!UUID.test(id!)) return invalid({ id: ["Invalid school ID format"] })
    const school = options.schools.find((s) => s.id === id)
    if (!school) return failure(404, "School not found")

    if (sub === "subscription") {
      if (parts.length === 3 && request.method === "GET") return ok("Subscription retrieved successfully", subscriptionView(school))
      if (parts.length === 3 && request.method === "POST") return createSubscription(school, request.body)
      if (parts.length === 3 && request.method === "PATCH") return updateSubscription(school, request.body)
      if (parts.length === 4 && adminId === "extend" && request.method === "POST") return extendSubscription(school, request.body)
      return failure(404, "Route not found")
    }

    // sub === "admins"
    if (parts.length === 3 && request.method === "GET") return ok("Administrators retrieved successfully", school.admins.map((a) => adminView(school, a)))
    if (!adminId || !UUID.test(adminId)) return invalid({ adminId: ["Invalid administrator ID format"] })
    const admin = school.admins.find((a) => a.id === adminId)
    if (!admin) return failure(404, "Administrator not found")
    if (parts.length === 4 && request.method === "GET") return ok("Administrator retrieved successfully", adminView(school, admin))
    if (parts.length === 5 && request.method === "PATCH" && (action === "deactivate" || action === "reactivate")) return setActive(school, admin, action === "reactivate", request.body)
    if (parts.length === 5 && request.method === "POST" && action === "reset-password") return resetPassword(school, admin, request.body)
    return failure(404, "Route not found")
  }

  function adminView(school: MockSchool, a: MockAdmin) {
    return { id: a.id, schoolId: school.id, name: a.name, email: a.email, isActive: a.isActive, mustChangePassword: a.mustChangePassword, passwordChangedAt: a.passwordChangedAt, createdAt: a.createdAt }
  }

  function createSubscription(school: MockSchool, raw: string): Reply {
    const body = parseBody(raw)
    if (!body) return failure(400, "Body is not valid JSON")
    const errors: Record<string, string[]> = {}
    for (const key of Object.keys(body)) if (!["plan", "status", "startDate", "endDate"].includes(key)) errors[key] = ["Unrecognized key"]
    if (typeof body.plan !== "string" || !PLAN.test(body.plan.trim())) errors.plan = ["plan must be a short identifier (letters, numbers, . _ -; at most 50 characters)"]
    if (body.status !== undefined && body.status !== "TRIAL" && body.status !== "ACTIVE") errors.status = ["Invalid option: expected one of TRIAL|ACTIVE"]
    if (!isRealDate(body.startDate)) errors.startDate = ["startDate must be a date as YYYY-MM-DD"]
    if (!isRealDate(body.endDate)) errors.endDate = ["endDate must be a date as YYYY-MM-DD"]
    if (!errors.startDate && !errors.endDate) {
      if ((body.endDate as string) < (body.startDate as string)) errors.endDate = ["endDate must not be before startDate"]
      else if ((body.endDate as string) < today) errors.endDate = ["endDate is already in the past"]
    }
    if (Object.keys(errors).length > 0) return invalid(errors)
    if (school.subscription) return failure(409, "This school already has a subscription. Update it instead", { code: "SUBSCRIPTION_EXISTS" })
    school.subscription = { plan: String(body.plan).trim(), status: String(body.status ?? "ACTIVE"), startDate: String(body.startDate), endDate: String(body.endDate) }
    record(school, "SUBSCRIPTION_INITIALIZED", "SUBSCRIPTION", school.id, { plan: school.subscription.plan, subscriptionStatus: school.subscription.status })
    return ok("Subscription created", subscriptionView(school), {}, 201)
  }

  function updateSubscription(school: MockSchool, raw: string): Reply {
    const body = parseBody(raw)
    if (!body) return failure(400, "Body is not valid JSON")
    const errors: Record<string, string[]> = {}
    for (const key of Object.keys(body)) if (!["plan", "status", "startDate", "endDate"].includes(key)) errors[key] = ["Unrecognized key"]
    if (body.plan !== undefined && (typeof body.plan !== "string" || !PLAN.test(body.plan.trim()))) errors.plan = ["plan must be a short identifier (letters, numbers, . _ -; at most 50 characters)"]
    if (body.status !== undefined && !STATUSES.includes(String(body.status))) errors.status = ["Invalid option: expected one of TRIAL|ACTIVE|EXPIRED|CANCELLED|SUSPENDED"]
    for (const key of ["startDate", "endDate"] as const) if (body[key] !== undefined && !isRealDate(body[key])) errors[key] = [`${key} must be a date as YYYY-MM-DD`]
    if (Object.keys(body).length === 0) errors[""] = ["Provide at least one of plan, status, startDate, endDate"]
    if (isRealDate(body.startDate) && isRealDate(body.endDate) && body.endDate < body.startDate) errors.endDate = ["endDate must not be before startDate"]
    if (Object.keys(errors).length > 0) return invalid(errors)
    const current = school.subscription
    if (!current) return failure(404, "This school has no subscription. Create one first", { code: "SUBSCRIPTION_NOT_FOUND" })
    const next = {
      plan: typeof body.plan === "string" ? body.plan.trim() : current.plan,
      status: typeof body.status === "string" ? body.status : current.status,
      startDate: typeof body.startDate === "string" ? body.startDate : current.startDate,
      endDate: typeof body.endDate === "string" ? body.endDate : current.endDate,
    }
    if (next.endDate < next.startDate) return invalid({ endDate: ["endDate must not be before startDate"] })
    const changedFields = (["plan", "status", "startDate", "endDate"] as const).filter((k) => next[k] !== current[k])
    if (changedFields.length === 0) return failure(409, "The subscription already has these values", { code: "NO_CHANGE" })
    school.subscription = next
    record(school, "SUBSCRIPTION_UPDATED", "SUBSCRIPTION", school.id, { changedFields: changedFields.join(","), previousStatus: current.status, status: next.status, endDate: next.endDate })
    return ok("Subscription updated", subscriptionView(school, { changedFields }))
  }

  function extendSubscription(school: MockSchool, raw: string): Reply {
    const body = parseBody(raw)
    if (!body) return failure(400, "Body is not valid JSON")
    const errors: Record<string, string[]> = {}
    for (const key of Object.keys(body)) if (!["endDate", "days"].includes(key)) errors[key] = ["Unrecognized key"]
    if (body.endDate !== undefined && !isRealDate(body.endDate)) errors.endDate = ["endDate must be a date as YYYY-MM-DD"]
    if (body.days !== undefined) {
      if (typeof body.days !== "number" || !Number.isInteger(body.days)) errors.days = ["days must be an integer"]
      else if (body.days < 1) errors.days = ["days must be at least 1"]
      else if (body.days > 3660) errors.days = ["days must not exceed 3660"]
    }
    if ((body.endDate === undefined) === (body.days === undefined)) errors[""] = ["Provide exactly one of endDate or days"]
    if (Object.keys(errors).length > 0) return invalid(errors)
    const current = school.subscription
    if (!current) return failure(404, "This school has no subscription. Create one first", { code: "SUBSCRIPTION_NOT_FOUND" })
    const newEnd = typeof body.endDate === "string" ? body.endDate : addDays(current.endDate, body.days as number)
    if (newEnd <= current.endDate) return invalid({ endDate: [`The new end date must be later than the current end date (${current.endDate})`] })
    school.subscription = { ...current, endDate: newEnd } // the status is NOT touched
    record(school, "SUBSCRIPTION_EXTENDED", "SUBSCRIPTION", school.id, { previousEndDate: current.endDate, endDate: newEnd, status: current.status })
    return ok("Subscription extended", subscriptionView(school))
  }

  function emptyBodyError(raw: string): Reply | null {
    const body = parseBody(raw)
    if (!body) return failure(400, "Body is not valid JSON")
    const extra = Object.keys(body)
    return extra.length > 0 ? invalid({ "": [`Unrecognized key: ${extra.join(", ")}`] }) : null
  }

  function setActive(school: MockSchool, admin: MockAdmin, active: boolean, raw: string): Reply {
    const bad = emptyBodyError(raw)
    if (bad) return bad
    if (admin.isActive === active) return failure(409, active ? "Administrator is already active" : "Administrator is already deactivated", { code: "NO_CHANGE" })
    admin.isActive = active
    let signedOut = 0
    if (!active) {
      signedOut = options.sessions.get(admin.id) ?? 0
      options.sessions.delete(admin.id)
    }
    record(school, active ? "ADMIN_REACTIVATED" : "ADMIN_DEACTIVATED", "ADMIN", admin.id, { adminEmail: admin.email, ...(active ? {} : { devicesSignedOut: signedOut }) })
    const schoolAccess = accessOf(school, today)
    const message = active
      ? schoolAccess.allowed ? "Administrator reactivated" : "Administrator reactivated, but the school is still refused (see schoolAccess.code)"
      : "Administrator deactivated and signed out"
    return ok(message, { admin: adminView(school, admin), schoolAccess, devicesSignedOut: signedOut })
  }

  function resetPassword(school: MockSchool, admin: MockAdmin, raw: string): Reply {
    const bad = emptyBodyError(raw)
    if (bad) return bad
    admin.mustChangePassword = true
    const signedOut = options.sessions.get(admin.id) ?? 0
    options.sessions.delete(admin.id)
    record(school, "ADMIN_PASSWORD_RESET", "ADMIN", admin.id, { adminEmail: admin.email, devicesSignedOut: signedOut })
    record(school, "TEMP_CREDENTIALS_ISSUED", "ADMIN", admin.id, { firstSignInChangeRequired: true })
    return ok(
      "A new temporary password was issued. It is shown only once",
      { schoolId: school.id, adminId: admin.id, adminName: admin.name, adminEmail: admin.email, isActive: admin.isActive, temporaryPassword: TEMP_PASSWORD, mustChangePassword: true, devicesSignedOut: signedOut },
      {},
      200,
      { "Cache-Control": "no-store" }
    )
  }

  function analytics(q: URLSearchParams): Reply {
    if (options.failWith?.analytics) return failure(options.failWith.analytics, "Analytics failed")
    const unknown = [...q.keys()].filter((key) => key !== "months")
    if (unknown.length > 0) return invalid({ "": [`Unrecognized key: ${unknown.join(", ")}`] })
    let months = 12
    if (q.has("months")) {
      const raw = q.get("months")!
      months = Number(raw)
      if (raw.trim() === "" || !Number.isInteger(months) || months < 1 || months > 60) return invalid({ months: ["months must be between 1 and 60"] })
    }
    const schools = options.schools
    const effective = (s: MockSchool): string => {
      const sub = s.subscription
      if (!sub) return "none"
      if (sub.status === "EXPIRED" || ((sub.status === "ACTIVE" || sub.status === "TRIAL") && sub.endDate < today)) return "expired"
      if ((sub.status === "ACTIVE" || sub.status === "TRIAL") && sub.startDate > today) return "notStarted"
      return sub.status === "ACTIVE" ? "active" : sub.status === "TRIAL" ? "trial" : sub.status === "CANCELLED" ? "cancelled" : "suspended"
    }
    const subscriptions = { active: 0, trial: 0, expired: 0, notStarted: 0, cancelled: 0, suspended: 0, none: 0 }
    for (const s of schools) subscriptions[effective(s) as keyof typeof subscriptions]++
    const [y, m] = today.split("-").map(Number) as [number, number]
    const schoolsCreatedByMonth = Array.from({ length: months }, (_, i) => {
      const index = y * 12 + (m - 1) - (months - 1 - i)
      const month = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`
      return { month, count: schools.filter((s) => s.createdAt.startsWith(month)).length }
    })
    return ok("Analytics retrieved successfully", {
      generatedAt: "2026-12-06T10:00:00.000Z",
      timeZone: "UTC",
      asOfDate: today,
      subscriptionGraceDays: 0,
      schools: { total: schools.length, active: schools.filter((s) => s.status === "ACTIVE").length, suspended: schools.filter((s) => s.status === "SUSPENDED").length },
      subscriptions,
      schoolsCreatedByMonth,
    })
  }

  function auditEvents(q: URLSearchParams): Reply {
    if (options.failWith?.audit) return failure(options.failWith.audit, "Audit failed")
    const allowed = new Set(["action", "actorType", "actorId", "schoolId", "targetType", "targetId", "search", "from", "to", "limit", "offset"])
    const unknown = [...q.keys()].filter((key) => !allowed.has(key))
    if (unknown.length > 0) return invalid({ "": [`Unrecognized key: ${unknown.join(", ")}`] })
    const errors: Record<string, string[]> = {}
    const enumCheck = (key: string, values: string[]) => {
      const v = q.get(key)
      if (v !== null && !values.includes(v)) errors[key] = [`Invalid option: expected one of ${values.join("|")}`]
    }
    // the backend's listAuditEventsQuerySchema (platform-audit.query.ts): the whole PlatformAuditAction enum (21), five target types, and a targetId that is a UUID or a 32-char lowercase hex
    enumCheck("action", ["SCHOOL_CREATED", "SCHOOL_ADMIN_CREATED", "TEMP_CREDENTIALS_ISSUED", "SUBSCRIPTION_INITIALIZED", "ADMIN_PASSWORD_CHANGED", "SCHOOL_SUSPENDED", "SCHOOL_REACTIVATED", "SUBSCRIPTION_UPDATED", "SUBSCRIPTION_EXTENDED", "ADMIN_DEACTIVATED", "ADMIN_REACTIVATED", "ADMIN_PASSWORD_RESET", "OWNER_LOGIN_SUCCEEDED", "OWNER_LOGIN_FAILED", "OWNER_LOGOUT", "OWNER_CREATED", "OWNER_PASSWORD_CHANGED", "OWNER_PASSWORD_RECOVERED", "OWNER_DEACTIVATED", "OWNER_REACTIVATED", "OWNER_SESSIONS_REVOKED", "REGISTRATION_INVITATION_CREATED", "REGISTRATION_INVITATION_REVOKED", "REGISTRATION_INVITATION_REGENERATED", "SCHOOL_ADMIN_REGISTERED", "SCHOOL_ADMIN_REGISTRATION_FAILED"])
    enumCheck("actorType", ["PLATFORM_OWNER", "SCHOOL_ADMIN", "SYSTEM"])
    enumCheck("targetType", ["SCHOOL", "ADMIN", "SUBSCRIPTION", "OWNER", "OWNER_LOGIN"])
    for (const key of ["actorId", "schoolId"]) if (q.has(key) && !UUID.test(q.get(key)!)) errors[key] = [`${key} must be a UUID`]
    if (q.has("targetId") && !UUID.test(q.get("targetId")!) && !/^[0-9a-f]{32}$/.test(q.get("targetId")!)) errors.targetId = ["targetId must be a UUID"]
    const limit = q.has("limit") ? Number(q.get("limit")) : 50
    const offset = q.has("offset") ? Number(q.get("offset")) : 0
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) errors.limit = ["limit must be between 1 and 200"]
    if (!Number.isInteger(offset) || offset < 0) errors.offset = ["offset must not be negative"]
    const search = q.get("search")
    if (search !== null && (search.trim() === "" || search.trim().length > 100)) errors.search = ["search must be between 1 and 100 characters"]
    for (const key of ["from", "to"]) if (q.has(key) && !isRealDate(q.get(key))) errors[key] = [`${key} must be a date (YYYY-MM-DD) or an ISO-8601 date-time with a time zone`]
    if (isRealDate(q.get("from")) && isRealDate(q.get("to")) && q.get("to")! < q.get("from")!) errors.to = ["to must not be before from"]
    if (Object.keys(errors).length > 0) return invalid(errors)

    const matching = options.schools.filter((s) => (search ? s.name.toLowerCase().includes(search.trim().toLowerCase()) || s.code.toLowerCase().includes(search.trim().toLowerCase()) : true)).map((s) => s.id)
    const from = q.get("from"), to = q.get("to")
    const rows = options.audit
      .filter((e) => (search ? e.schoolId !== null && matching.includes(e.schoolId) : true))
      .filter((e) => (q.get("action") ? e.action === q.get("action") : true))
      .filter((e) => (q.get("actorType") ? e.actorType === q.get("actorType") : true))
      .filter((e) => (q.get("actorId") ? e.actorId === q.get("actorId") : true))
      .filter((e) => (q.get("schoolId") ? e.schoolId === q.get("schoolId") : true))
      .filter((e) => (q.get("targetType") ? e.targetType === q.get("targetType") : true))
      .filter((e) => (q.get("targetId") ? e.targetId === q.get("targetId") : true))
      .filter((e) => (from ? e.createdAt >= `${from}T00:00:00.000Z` : true))
      .filter((e) => (to ? e.createdAt <= `${to}T23:59:59.999Z` : true))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    const items = rows.slice(offset, offset + limit).map((e) => {
      const school = options.schools.find((s) => s.id === e.schoolId)
      const scrubbed: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(e.metadata ?? {})) if (!FORBIDDEN_METADATA_KEY.test(k)) scrubbed[k] = v
      return {
        id: e.id,
        action: e.action,
        actorType: e.actorType,
        actorId: e.actorId,
        actorName: e.actorType === "PLATFORM_OWNER" && e.actorId ? "Test Owner" : null,
        targetType: e.targetType,
        targetId: e.targetId,
        schoolId: e.schoolId,
        schoolName: school?.name ?? null,
        schoolCode: school?.code ?? null,
        metadata: e.metadata === null ? null : scrubbed,
        createdAt: e.createdAt,
      }
    })
    return ok("Audit events retrieved successfully", items, { meta: { total: rows.length, limit, offset } })
  }
}
