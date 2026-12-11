import { z } from "zod"
import { ApiError, api, type ApiClientInstance } from "./client.ts"

// The owner API for schools (Phase 4B). Every function talks to THIS portal's same-origin proxy through the shared API client; there is no backend URL, no token and no
// cookie handling here. The response schemas mirror the backend contract (src/modules/platform-school, platform-subscription, platform-school-admin) and nothing more:
// unknown extra fields are dropped on parse, and a reply that does not match is an "unexpected response" error, never a half-trusted object.
//
// The one-time registration code only ever exists in the `create` and `generateInvitation` results. This module never stores, logs or caches it; callers must keep it in
// component state only. The school's first administrator registers on the school app with the school ID and this code (backend POST /api/admin/register).

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isSchoolId = (value: unknown): value is string => typeof value === "string" && UUID_PATTERN.test(value)

export const SCHOOL_STATUSES = ["ACTIVE", "SUSPENDED"] as const
export const SUBSCRIPTION_STATUSES = ["TRIAL", "ACTIVE", "EXPIRED", "CANCELLED", "SUSPENDED"] as const
/** Subscription filter values the list endpoint accepts: a status, or NONE for schools without a subscription. */
export const SUBSCRIPTION_FILTERS = [...SUBSCRIPTION_STATUSES, "NONE"] as const
/** What the owner may choose when creating a school; the backend refuses the other statuses at creation. */
export const CREATABLE_SUBSCRIPTION_STATUSES = ["TRIAL", "ACTIVE"] as const
export const SCHOOL_TYPES = ["PRIMARY", "SECONDARY", "CUSTOM"] as const

export type SchoolStatus = (typeof SCHOOL_STATUSES)[number]
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]
export type SubscriptionFilter = (typeof SUBSCRIPTION_FILTERS)[number]

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const schoolId = z.string().regex(UUID_PATTERN)

/** A school's subscription, or null: a school without one is unmetered (the backend allows it). */
export const subscriptionSchema = z
  .object({ plan: z.string(), status: z.enum(SUBSCRIPTION_STATUSES), startDate: isoDate, endDate: isoDate })
  .nullable()
export type SchoolSubscription = z.infer<typeof subscriptionSchema>

/** The backend's own verdict on whether the school may use the platform right now. The portal never recomputes it. */
export const accessSchema = z.object({ allowed: z.boolean(), code: z.string().nullable() })
export type SchoolAccess = z.infer<typeof accessSchema>

const schoolCore = {
  id: schoolId,
  name: z.string(),
  code: z.string(),
  // a string, not an enum: a school type added later must not break the page (it is shown as returned)
  schoolType: z.string(),
  status: z.enum(SCHOOL_STATUSES),
  createdAt: z.string(),
  subscription: subscriptionSchema,
  access: accessSchema,
}

export const schoolListItemSchema = z.object({ ...schoolCore, adminCount: z.number().int().nonnegative() })
export type SchoolListItem = z.infer<typeof schoolListItemSchema>

/** An administrator who registered with a registration code gave no name: `name` is null (show the email instead, see adminDisplayName). */
export const schoolAdminSchema = z.object({
  id: schoolId,
  name: z.string().nullable(),
  email: z.string(),
  isActive: z.boolean(),
  mustChangePassword: z.boolean(),
  passwordChangedAt: z.string().nullable(),
  createdAt: z.string(),
})
export type SchoolAdmin = z.infer<typeof schoolAdminSchema>

export const auditEventSchema = z.object({
  id: z.string(),
  // strings, not enums: an action added later is shown (humanised) instead of failing the page
  action: z.string(),
  actorType: z.string(),
  actorId: z.string().nullable(),
  targetType: z.string(),
  targetId: z.string(),
  createdAt: z.string(),
})
export type SchoolAuditEvent = z.infer<typeof auditEventSchema>

export const schoolDetailSchema = z.object({ ...schoolCore, admins: z.array(schoolAdminSchema), recentAuditEvents: z.array(auditEventSchema) })
export type SchoolDetail = z.infer<typeof schoolDetailSchema>

/** What suspend and reactivate return: the school as the list shows it (without the administrator count), and the status it had before. */
export const schoolLifecycleSchema = z.object({ ...schoolCore, previousStatus: z.enum(SCHOOL_STATUSES) })
export type SchoolLifecycleResult = z.infer<typeof schoolLifecycleSchema>

export const schoolSubscriptionViewSchema = z.object({ schoolId, schoolStatus: z.enum(SCHOOL_STATUSES), subscription: subscriptionSchema, access: accessSchema })
export type SchoolSubscriptionView = z.infer<typeof schoolSubscriptionViewSchema>

export const INVITATION_STATUSES = ["NONE", "PENDING", "CONSUMED", "REVOKED", "EXPIRED"] as const
export type InvitationStatus = (typeof INVITATION_STATUSES)[number]

/** A school's registration invitation (backend GET .../registration-invitation): status and dates only, never the code or its hash. */
export const registrationInvitationSchema = z.object({
  schoolId,
  status: z.enum(INVITATION_STATUSES),
  createdAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  consumedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  adminCount: z.number().int().nonnegative(),
  canGenerate: z.boolean(),
})
export type RegistrationInvitation = z.infer<typeof registrationInvitationSchema>

/** The same plus the one-time code: ONLY in the response that issues it (school creation, or POST .../registration-invitation). */
export const issuedInvitationSchema = registrationInvitationSchema.extend({ status: z.literal("PENDING"), expiresAt: z.string(), registrationCode: z.string().min(1) })
export type IssuedInvitation = z.infer<typeof issuedInvitationSchema>

/** The ONE creation response, carrying the school's one-time registration code. No administrator is created: they register with the code. */
export const createdSchoolSchema = z.object({
  schoolId,
  schoolName: z.string(),
  schoolCode: z.string(),
  schoolType: z.string(),
  subscription: subscriptionSchema,
  registrationInvitation: issuedInvitationSchema,
})
export type CreatedSchool = z.infer<typeof createdSchoolSchema>

const listMetaSchema = z.object({ total: z.number().int().nonnegative(), limit: z.number().int().positive(), offset: z.number().int().nonnegative() })

export interface SchoolListParams {
  search?: string
  status?: SchoolStatus
  subscriptionStatus?: SubscriptionFilter
  limit?: number
  offset?: number
}

export interface SchoolListResult {
  items: SchoolListItem[]
  total: number
  limit: number
  offset: number
}

/** The body of POST /api/platform/schools, exactly the backend's field names. */
export interface CreateSchoolRequest {
  schoolName: string
  shortCode: string
  schoolType: (typeof SCHOOL_TYPES)[number]
  subscriptionPlan: string
  subscriptionStatus: (typeof CREATABLE_SUBSCRIPTION_STATUSES)[number]
  subscriptionStartDate: string
  subscriptionEndDate: string
}

export function schoolPath(id: string, suffix = ""): string {
  // A programming error, not a runtime condition: callers validate the id first (the details page does so on the server). Never build a path from an unchecked string.
  if (!isSchoolId(id)) throw new Error("A school id must be a UUID")
  return `/api/platform/schools/${id}${suffix}`
}

export function createSchoolsApi(client: ApiClientInstance = api) {
  return {
    /** GET /api/platform/schools. Backend filtering and paging are authoritative: `total` is the count before paging. */
    async list(params: SchoolListParams, signal?: AbortSignal): Promise<SchoolListResult> {
      const result = await client.get("/api/platform/schools", { schema: z.array(schoolListItemSchema), query: { ...params }, signal })
      const meta = listMetaSchema.safeParse(result.meta)
      if (!meta.success) throw new ApiError({ message: "Unexpected response from the server.", status: 200, kind: "unexpected", code: "RESPONSE_SHAPE" })
      return { items: result.data, ...meta.data }
    },

    /** GET /api/platform/schools/:id: the school, its subscription and access, its administrators and its 20 most recent audit events. */
    async get(id: string, signal?: AbortSignal): Promise<SchoolDetail> {
      return (await client.get(schoolPath(id), { schema: schoolDetailSchema, signal })).data
    },

    /** GET /api/platform/schools/:id/subscription. The details response already carries the same subscription and access; use this only for a refresh of just that part. */
    async getSubscription(id: string, signal?: AbortSignal): Promise<SchoolSubscriptionView> {
      return (await client.get(schoolPath(id, "/subscription"), { schema: schoolSubscriptionViewSchema, signal })).data
    },

    /** GET /api/platform/schools/:id/admins. The details response already carries the same administrators (without `schoolId`). */
    async listAdmins(id: string, signal?: AbortSignal): Promise<SchoolAdmin[]> {
      return (await client.get(schoolPath(id, "/admins"), { schema: z.array(schoolAdminSchema), signal })).data
    },

    /** POST /api/platform/schools. The result is the only place the registration code exists: keep it in component state, never in a cache, storage or log. */
    async create(body: CreateSchoolRequest): Promise<CreatedSchool> {
      return (await client.post("/api/platform/schools", { schema: createdSchoolSchema, body })).data
    },

    /** GET /api/platform/schools/:id/registration-invitation: whether the school's code is pending, consumed, expired or revoked. Never the code. */
    async getInvitation(id: string, signal?: AbortSignal): Promise<RegistrationInvitation> {
      return (await client.get(schoolPath(id, "/registration-invitation"), { schema: registrationInvitationSchema, signal })).data
    },

    /**
     * POST /api/platform/schools/:id/registration-invitation: a NEW one-time code, shown once. Refused (409) while a code is pending (INVITATION_PENDING: revoke it first)
     * or when the school already has an administrator (SCHOOL_HAS_ADMIN). Keep the result in component state only.
     */
    async generateInvitation(id: string): Promise<IssuedInvitation> {
      return (await client.post(schoolPath(id, "/registration-invitation"), { schema: issuedInvitationSchema })).data
    },

    /** POST /api/platform/schools/:id/registration-invitation/revoke: the pending code stops working at once. 409 NO_PENDING_INVITATION when there is none. */
    async revokeInvitation(id: string): Promise<RegistrationInvitation> {
      return (await client.post(schoolPath(id, "/registration-invitation/revoke"), { schema: registrationInvitationSchema })).data
    },

    /** PATCH /api/platform/schools/:id/suspend. Resolves with the backend's message (shown to the owner as is) and the school. 409 NO_CHANGE rejects as an ApiError. */
    async suspend(id: string, reason?: string): Promise<{ message: string; school: SchoolLifecycleResult }> {
      const trimmed = reason?.trim()
      const result = await client.patch(schoolPath(id, "/suspend"), { schema: schoolLifecycleSchema, body: trimmed ? { reason: trimmed } : {} })
      return { message: result.message, school: result.data }
    },

    /** PATCH /api/platform/schools/:id/reactivate. This touches the school account only; `school.access` says whether the subscription still refuses it. */
    async reactivate(id: string): Promise<{ message: string; school: SchoolLifecycleResult }> {
      const result = await client.patch(schoolPath(id, "/reactivate"), { schema: schoolLifecycleSchema, body: {} })
      return { message: result.message, school: result.data }
    },
  }
}

export const schoolsApi = createSchoolsApi()
