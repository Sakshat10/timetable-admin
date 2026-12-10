// A stateful stand-in for the backend's /api/platform/schools* routes, written from the backend's route and schema files (platform-school.*, platform-subscription.*,
// platform-school-admin.*): same envelope, same filters and paging, same 400/401/403/404/409 behaviour, same one-time temporary password. It is the contract reference
// for the tests, so a test that passes here means the portal agrees with the backend's documented behaviour. Nothing talks to a database or the network.

import { OWNER_TOKEN, ownerAuthResponder, type Recorded, type Reply, type Responder } from "./mock-backend.ts"

/** The one value that must never appear in a log, a cache, storage or a page payload. */
export const TEMP_PASSWORD = "Zk7-TEMP-PASSWORD-SENTINEL-9f3a"

export interface MockAdmin {
  id: string
  name: string
  email: string
  isActive: boolean
  mustChangePassword: boolean
  passwordChangedAt: string | null
  createdAt: string
}
export interface MockSchool {
  id: string
  name: string
  code: string
  schoolType: string
  status: "ACTIVE" | "SUSPENDED"
  createdAt: string
  subscription: { plan: string; status: string; startDate: string; endDate: string } | null
  admins: MockAdmin[]
  events: Array<{ id: string; action: string; actorType: string; actorId: string | null; targetType: string; targetId: string; createdAt: string }>
}

export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`

export function school(n: number, patch: Partial<MockSchool> = {}): MockSchool {
  const id = uuid(n)
  return {
    id,
    name: `Sentinel School ${n}`,
    code: `SENT-${n}`,
    schoolType: "SECONDARY",
    status: "ACTIVE",
    createdAt: `2026-0${(n % 9) + 1}-15T09:30:00.000Z`,
    subscription: { plan: "starter", status: "ACTIVE", startDate: "2026-01-01", endDate: "2099-12-31" },
    admins: [
      { id: uuid(1000 + n), name: `Admin ${n}`, email: `admin${n}@sentinel-${n}.example`, isActive: true, mustChangePassword: true, passwordChangedAt: null, createdAt: "2026-01-15T09:30:00.000Z" },
    ],
    events: [{ id: uuid(2000 + n), action: "SCHOOL_CREATED", actorType: "PLATFORM_OWNER", actorId: uuid(1), targetType: "SCHOOL", targetId: id, createdAt: "2026-01-15T09:30:00.000Z" }],
    ...patch,
  }
}

const json = (status: number, body: unknown, headers?: Record<string, string>): Reply => ({ status, body, ...(headers ? { headers } : {}) })
const failure = (status: number, message: string, extra: Record<string, unknown> = {}): Reply => json(status, { success: false, message, ...extra })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const accessOf = (s: MockSchool): { allowed: boolean; code: string | null } => {
  if (s.status === "SUSPENDED") return { allowed: false, code: "SCHOOL_SUSPENDED" }
  const sub = s.subscription
  if (sub && sub.status === "EXPIRED") return { allowed: false, code: "SUBSCRIPTION_EXPIRED" }
  if (sub && sub.status === "CANCELLED") return { allowed: false, code: "SUBSCRIPTION_CANCELLED" }
  if (sub && sub.status === "SUSPENDED") return { allowed: false, code: "SUBSCRIPTION_SUSPENDED" }
  return { allowed: true, code: null }
}
const summary = (s: MockSchool) => ({ id: s.id, name: s.name, code: s.code, schoolType: s.schoolType, status: s.status, createdAt: s.createdAt, subscription: s.subscription, access: accessOf(s) })

export interface SchoolsBackendOptions {
  cookie: string
  adminOrigin: string
  schools: MockSchool[]
}

/** Responds like the backend. `options.schools` is mutated by create, suspend and reactivate, exactly as the database would be. */
export function schoolsResponder(options: SchoolsBackendOptions): Responder {
  const auth = ownerAuthResponder(options.cookie, options.adminOrigin)
  return (request: Recorded): Reply => {
    const url = new URL(request.url, "http://backend.invalid")
    if (!url.pathname.startsWith("/api/platform/schools")) return auth(request)

    const signedIn = String(request.headers.cookie ?? "").split(";").some((part) => part.trim() === `${options.cookie}=${OWNER_TOKEN}`)
    if (!signedIn) return failure(401, "Authentication required")
    const writes = request.method !== "GET"
    if (writes && request.headers.origin !== options.adminOrigin) return failure(403, "Request origin is not allowed")

    const parts = url.pathname.split("/").filter(Boolean).slice(2) // after api/platform: ["schools", id?, sub?]
    const [, id, sub] = parts

    if (parts.length === 1 && request.method === "GET") return list(options.schools, url.searchParams)
    if (parts.length === 1 && request.method === "POST") return create(options.schools, request.body)

    if (id !== undefined && !UUID.test(id)) return failure(400, "Validation failed", { errors: { id: ["Invalid school ID format"] } })
    const found = options.schools.find((s) => s.id === id)
    if (id !== undefined && !found) return failure(404, "School not found")
    if (!found) return failure(404, "Route not found")

    if (parts.length === 2 && request.method === "GET") {
      return json(200, { success: true, message: "School retrieved successfully", data: { ...summary(found), admins: found.admins, recentAuditEvents: found.events.slice(0, 20) } })
    }
    if (sub === "subscription" && request.method === "GET") {
      return json(200, { success: true, message: "Subscription retrieved successfully", data: { schoolId: found.id, schoolStatus: found.status, subscription: found.subscription, access: accessOf(found) } })
    }
    if (sub === "admins" && request.method === "GET") {
      return json(200, { success: true, message: "Administrators retrieved successfully", data: found.admins.map((a) => ({ ...a, schoolId: found.id })) })
    }
    if ((sub === "suspend" || sub === "reactivate") && request.method === "PATCH") return lifecycle(found, sub, request.body)
    return failure(404, "Route not found")
  }
}

function list(schools: MockSchool[], q: URLSearchParams): Reply {
  const allowed = new Set(["search", "status", "subscriptionStatus", "limit", "offset"])
  const unknown = [...q.keys()].filter((key) => !allowed.has(key))
  if (unknown.length > 0) return failure(400, "Validation failed", { errors: { "": [`Unrecognized key: ${unknown.join(", ")}`] } })
  const limit = q.has("limit") ? Number(q.get("limit")) : 50
  const offset = q.has("offset") ? Number(q.get("offset")) : 0
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return failure(400, "Validation failed", { errors: { limit: ["limit must be between 1 and 200"] } })
  if (!Number.isInteger(offset) || offset < 0) return failure(400, "Validation failed", { errors: { offset: ["offset must not be negative"] } })
  const search = q.get("search")?.trim().toLowerCase()
  const status = q.get("status")
  const subscriptionStatus = q.get("subscriptionStatus")
  const rows = schools
    .filter((s) => (status ? s.status === status : true))
    .filter((s) => (subscriptionStatus === "NONE" ? s.subscription === null : subscriptionStatus ? s.subscription?.status === subscriptionStatus : true))
    .filter((s) => (search ? s.name.toLowerCase().includes(search) || s.code.toLowerCase().includes(search) : true))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
  const data = rows.slice(offset, offset + limit).map((s) => ({ ...summary(s), adminCount: s.admins.length }))
  return json(200, { success: true, message: "Schools retrieved successfully", data, meta: { total: rows.length, limit, offset } })
}

const REQUIRED = ["schoolName", "shortCode", "schoolType", "adminName", "adminEmail", "subscriptionPlan", "subscriptionStartDate", "subscriptionEndDate"] as const
const KNOWN = new Set<string>([...REQUIRED, "subscriptionStatus"])

function create(schools: MockSchool[], raw: string): Reply {
  let body: Record<string, unknown>
  try {
    body = JSON.parse(raw || "{}") as Record<string, unknown>
  } catch {
    return failure(400, "Body is not valid JSON")
  }
  const errors: Record<string, string[]> = {}
  for (const key of Object.keys(body)) if (!KNOWN.has(key)) errors[key] = ["Unrecognized key"] // strict: a caller-supplied id is refused
  for (const key of REQUIRED) if (typeof body[key] !== "string" || String(body[key]).trim() === "") errors[key] = [`${key} is required`]
  if (body.subscriptionStatus !== undefined && body.subscriptionStatus !== "TRIAL" && body.subscriptionStatus !== "ACTIVE") errors.subscriptionStatus = ["Invalid option: expected one of TRIAL|ACTIVE"]
  if (typeof body.adminEmail === "string" && body.adminEmail !== "" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.adminEmail)) errors.adminEmail = ["Invalid email format"]
  if (typeof body.subscriptionStartDate === "string" && typeof body.subscriptionEndDate === "string" && body.subscriptionEndDate < body.subscriptionStartDate) errors.subscriptionEndDate = ["subscriptionEndDate must not be before subscriptionStartDate"]
  if (Object.keys(errors).length > 0) return failure(400, "Validation failed", { errors })
  const code = String(body.shortCode).trim().toUpperCase()
  if (schools.some((s) => s.code === code)) return failure(409, "School code already exists")

  const n = 500 + schools.length
  const created = school(n, {
    name: String(body.schoolName).trim(),
    code,
    schoolType: String(body.schoolType),
    createdAt: "2026-12-06T10:00:00.000Z",
    subscription: { plan: String(body.subscriptionPlan), status: String(body.subscriptionStatus ?? "ACTIVE"), startDate: String(body.subscriptionStartDate), endDate: String(body.subscriptionEndDate) },
    admins: [{ id: uuid(1500 + n), name: String(body.adminName), email: String(body.adminEmail).toLowerCase(), isActive: true, mustChangePassword: true, passwordChangedAt: null, createdAt: "2026-12-06T10:00:00.000Z" }],
  })
  schools.push(created)
  return json(201, {
    success: true,
    message: "School created. The temporary password is shown only once",
    data: {
      schoolId: created.id,
      schoolName: created.name,
      schoolCode: created.code,
      schoolType: created.schoolType,
      adminId: created.admins[0]!.id,
      adminName: created.admins[0]!.name,
      adminEmail: created.admins[0]!.email,
      temporaryPassword: TEMP_PASSWORD,
      mustChangePassword: true,
      subscription: created.subscription,
    },
  })
}

function lifecycle(found: MockSchool, action: "suspend" | "reactivate", raw: string): Reply {
  let body: Record<string, unknown> = {}
  try {
    body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
  } catch {
    return failure(400, "Body is not valid JSON")
  }
  const allowedKeys = action === "suspend" ? ["reason"] : []
  const extra = Object.keys(body).filter((key) => !allowedKeys.includes(key))
  if (extra.length > 0) return failure(400, "Validation failed", { errors: { "": [`Unrecognized key: ${extra.join(", ")}`] } })
  const from = found.status
  const to = action === "suspend" ? "SUSPENDED" : "ACTIVE"
  if (from === to) return failure(409, action === "suspend" ? "School is already suspended" : "School is not suspended", { code: "NO_CHANGE" })
  found.status = to
  const message = action === "suspend" ? "School suspended. Its administrators are refused at once; no data was deleted" : accessOf(found).allowed ? "School reactivated" : "School account reactivated, but access is still refused (see access.code)"
  return json(200, { success: true, message, data: { ...summary(found), previousStatus: from } })
}
