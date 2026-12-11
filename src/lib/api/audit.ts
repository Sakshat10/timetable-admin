import { z } from "zod"
import { ApiError, api, type ApiClientInstance } from "./client.ts"

// GET /api/platform/audit-events (Phase 4C): the platform's append-only audit trail, newest first. The backend filters, searches and pages; this module only sends the
// query and types the answer. The portal invents no event type, outcome or description: it shows what the backend recorded.

/** The actions on schools, administrators and subscriptions: the backend's original `PlatformAuditAction` values (12). */
const SCHOOL_ACTIONS = [
  "SCHOOL_CREATED",
  "SCHOOL_ADMIN_CREATED",
  "TEMP_CREDENTIALS_ISSUED",
  "SUBSCRIPTION_INITIALIZED",
  "ADMIN_PASSWORD_CHANGED",
  "SCHOOL_SUSPENDED",
  "SCHOOL_REACTIVATED",
  "SUBSCRIPTION_UPDATED",
  "SUBSCRIPTION_EXTENDED",
  "ADMIN_DEACTIVATED",
  "ADMIN_REACTIVATED",
  "ADMIN_PASSWORD_RESET",
] as const
/** The platform owner's own account events (9), added by backend migration `20261209090000_add_owner_security_and_audit_actions`. */
const OWNER_ACTIONS = [
  "OWNER_LOGIN_SUCCEEDED",
  "OWNER_LOGIN_FAILED",
  "OWNER_LOGOUT",
  "OWNER_CREATED",
  "OWNER_PASSWORD_CHANGED",
  "OWNER_PASSWORD_RECOVERED",
  "OWNER_DEACTIVATED",
  "OWNER_REACTIVATED",
  "OWNER_SESSIONS_REVOKED",
] as const

/** School administrator self-registration with one-time codes (5), added by backend migration `20261211090000_add_registration_invitations`. */
const REGISTRATION_ACTIONS = [
  "REGISTRATION_INVITATION_CREATED",
  "REGISTRATION_INVITATION_REVOKED",
  "REGISTRATION_INVITATION_REGENERATED",
  "SCHOOL_ADMIN_REGISTERED",
  "SCHOOL_ADMIN_REGISTRATION_FAILED",
] as const

/**
 * Every audit action the backend records and accepts in `?action=`: its whole `PlatformAuditAction` enum (26 values), which `listAuditEventsQuerySchema` repeats
 * (`ACTIONS` in the backend's platform-audit.query.ts). The portal knows a label for each (`auditActionLabel`). An action the backend adds later is still SHOWN
 * (humanised): the response is parsed as a string, never as this list.
 */
export const AUDIT_ACTIONS = [...SCHOOL_ACTIONS, ...OWNER_ACTIONS, ...REGISTRATION_ACTIONS] as const
export const AUDIT_ACTOR_TYPES = ["PLATFORM_OWNER", "SCHOOL_ADMIN", "SYSTEM"] as const
/**
 * Every `targetType` the backend writes and accepts in `?targetType=`. `OWNER` is a platform owner's account (sign-in, sign-out, creation, password and session
 * events). `OWNER_LOGIN` is a FAILED sign-in: the `OWNER_LOGIN_FAILED` event points at the attempted email, not at an owner, and its target id is a 32-character hash
 * of that email (see AUDIT_HASHED_TARGET_ID). So `targetType=OWNER` does NOT include failed sign-ins; they are `targetType=OWNER_LOGIN`.
 */
export const AUDIT_TARGET_TYPES = ["SCHOOL", "ADMIN", "SUBSCRIPTION", "OWNER", "OWNER_LOGIN"] as const

/** What the Audit Logs filters offer. Today that is everything the backend knows; they stay separate names so the page depends on "what can be filtered", not on "what exists". */
export const AUDIT_FILTERABLE_ACTIONS: readonly AuditAction[] = AUDIT_ACTIONS
export const AUDIT_FILTERABLE_TARGET_TYPES: readonly AuditTargetType[] = AUDIT_TARGET_TYPES

/**
 * `?targetId=` takes a UUID (a school, administrator, subscription or owner) or, for `OWNER_LOGIN` events, exactly 32 LOWERCASE hexadecimal characters: the keyed hash
 * of the attempted email (backend: `targetId` in platform-audit.query.ts). Anything else is a 400, so the portal does not send it.
 */
export const AUDIT_HASHED_TARGET_ID = /^[0-9a-f]{32}$/
/** The backend's largest page. */
export const AUDIT_LIMIT_MAX = 200
export const AUDIT_SEARCH_MAX_LENGTH = 100

export type AuditAction = (typeof AUDIT_ACTIONS)[number]
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number]
export type AuditTargetType = (typeof AUDIT_TARGET_TYPES)[number]

/** Only strings, numbers, booleans and null: the backend refuses anything else, and scrubs credential-looking keys on read. */
const metadataSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullable()

export const auditEventItemSchema = z.object({
  id: z.string(),
  // strings, not enums: an action added later is shown (humanised) instead of failing the page
  action: z.string(),
  actorType: z.string(),
  actorId: z.string().nullable(),
  actorName: z.string().nullable(),
  targetType: z.string(),
  targetId: z.string(),
  schoolId: z.string().nullable(),
  schoolName: z.string().nullable(),
  schoolCode: z.string().nullable(),
  metadata: metadataSchema,
  createdAt: z.string(),
})
export type AuditEventItem = z.infer<typeof auditEventItemSchema>

export interface AuditListParams {
  action?: AuditAction
  actorType?: AuditActorType
  actorId?: string
  schoolId?: string
  targetType?: AuditTargetType
  targetId?: string
  search?: string
  /** YYYY-MM-DD (the whole UTC day) or an ISO-8601 instant with a zone. */
  from?: string
  to?: string
  limit?: number
  offset?: number
}

export interface AuditListResult {
  items: AuditEventItem[]
  total: number
  limit: number
  offset: number
}

const listMetaSchema = z.object({ total: z.number().int().nonnegative(), limit: z.number().int().positive(), offset: z.number().int().nonnegative() })

export function createAuditApi(client: ApiClientInstance = api) {
  return {
    async list(params: AuditListParams, signal?: AbortSignal): Promise<AuditListResult> {
      const result = await client.get("/api/platform/audit-events", { schema: z.array(auditEventItemSchema), query: { ...params }, signal })
      const meta = listMetaSchema.safeParse(result.meta)
      if (!meta.success) throw new ApiError({ message: "Unexpected response from the server.", status: 200, kind: "unexpected", code: "RESPONSE_SHAPE" })
      return { items: result.data, ...meta.data }
    },
  }
}

export const auditApi = createAuditApi()
