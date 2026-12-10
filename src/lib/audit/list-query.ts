// Turns the Audit Logs page's filters into the backend's query parameters (and into URL search parameters, so a filtered view survives navigation and can be shared),
// and decides how event metadata is shown. The backend is authoritative for filtering, searching, ordering and paging; nothing here filters or sorts rows.

import {
  AUDIT_ACTOR_TYPES,
  AUDIT_FILTERABLE_ACTIONS,
  AUDIT_FILTERABLE_TARGET_TYPES,
  AUDIT_HASHED_TARGET_ID,
  AUDIT_SEARCH_MAX_LENGTH,
  type AuditAction,
  type AuditActorType,
  type AuditListParams,
  type AuditTargetType,
} from "../api/audit.ts"
import { UUID_PATTERN } from "../api/schools.ts"

export const AUDIT_PAGE_SIZE = 25

export interface AuditControls {
  search: string
  action: string
  actorType: string
  targetType: string
  actorId: string
  schoolId: string
  targetId: string
  /** YYYY-MM-DD */
  from: string
  to: string
  /** 1-based. */
  page: number
}

export const initialAuditControls: AuditControls = { search: "", action: "", actorType: "", targetType: "", actorId: "", schoolId: "", targetId: "", from: "", to: "", page: 1 }

const FILTER_KEYS = ["search", "action", "actorType", "targetType", "actorId", "schoolId", "targetId", "from", "to"] as const satisfies readonly (keyof AuditControls)[]
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const isRealDate = (value: string): boolean => ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
const isUuid = (value: string): boolean => UUID_PATTERN.test(value)
/** What the backend accepts as `targetId`: a UUID, or the 32-character LOWERCASE hex hash that failed-sign-in (OWNER_LOGIN) events carry. Nothing else. */
const isTargetId = (value: string): boolean => isUuid(value) || AUDIT_HASHED_TARGET_ID.test(value)
const oneOf = <T extends string>(list: readonly T[], value: string): value is T => (list as readonly string[]).includes(value)

export type AuditControlErrors = Partial<Record<"actorId" | "schoolId" | "targetId" | "from" | "to", string>>

/** What is wrong with the filters as typed. Invalid values are explained and are NOT sent (the backend would answer 400). */
export function validateAuditControls(controls: AuditControls): AuditControlErrors {
  const errors: AuditControlErrors = {}
  for (const key of ["actorId", "schoolId"] as const) {
    const value = controls[key].trim()
    if (value !== "" && !isUuid(value)) errors[key] = "Enter a full UUID, or clear this field."
  }
  const targetId = controls.targetId.trim()
  if (targetId !== "" && !isTargetId(targetId)) errors.targetId = "Enter a full UUID or a 32-character lowercase hex id, or clear this field."
  const from = controls.from.trim()
  const to = controls.to.trim()
  if (from !== "" && !isRealDate(from)) errors.from = "Enter a real date (YYYY-MM-DD)."
  if (to !== "" && !isRealDate(to)) errors.to = "Enter a real date (YYYY-MM-DD)."
  if (errors.from === undefined && errors.to === undefined && from !== "" && to !== "" && to < from) errors.to = "The end date must not be before the start date."
  return errors
}

/** The query sent to the backend: only filters that are set AND valid; a bad page or an unknown value is dropped rather than sent. */
export function buildAuditParams(controls: AuditControls): AuditListParams {
  const errors = validateAuditControls(controls)
  const search = controls.search.trim().slice(0, AUDIT_SEARCH_MAX_LENGTH)
  const page = Number.isInteger(controls.page) && controls.page >= 1 ? controls.page : 1
  const params: AuditListParams = { limit: AUDIT_PAGE_SIZE, offset: (page - 1) * AUDIT_PAGE_SIZE }
  if (search !== "") params.search = search
  if (oneOf<AuditAction>(AUDIT_FILTERABLE_ACTIONS, controls.action)) params.action = controls.action
  if (oneOf<AuditActorType>(AUDIT_ACTOR_TYPES, controls.actorType)) params.actorType = controls.actorType
  if (oneOf<AuditTargetType>(AUDIT_FILTERABLE_TARGET_TYPES, controls.targetType)) params.targetType = controls.targetType
  for (const key of ["actorId", "schoolId", "targetId"] as const) {
    const value = controls[key].trim()
    if (value !== "" && errors[key] === undefined) params[key] = value.toLowerCase()
  }
  for (const key of ["from", "to"] as const) {
    const value = controls[key].trim()
    if (value !== "" && errors[key] === undefined) params[key] = value
  }
  return params
}

export const hasActiveAuditFilters = (controls: AuditControls): boolean => FILTER_KEYS.some((key) => controls[key].trim() !== "")

/** Controls from URL search parameters. Anything unknown or malformed falls back to "not set"; the URL is never trusted. */
export function parseAuditControls(search: URLSearchParams): AuditControls {
  const text = (key: keyof AuditControls, max = 200): string => (search.get(key) ?? "").trim().slice(0, max)
  const page = Number(search.get("page"))
  return {
    search: text("search", AUDIT_SEARCH_MAX_LENGTH),
    action: oneOf(AUDIT_FILTERABLE_ACTIONS, text("action")) ? text("action") : "",
    actorType: oneOf(AUDIT_ACTOR_TYPES, text("actorType")) ? text("actorType") : "",
    targetType: oneOf(AUDIT_FILTERABLE_TARGET_TYPES, text("targetType")) ? text("targetType") : "",
    actorId: text("actorId", 40),
    schoolId: text("schoolId", 40),
    targetId: text("targetId", 40),
    from: text("from", 10),
    to: text("to", 10),
    page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
  }
}

/** The URL search parameters for a set of controls: only what is set, so the default view has a clean URL. */
export function auditControlsToSearchParams(controls: AuditControls): URLSearchParams {
  const out = new URLSearchParams()
  for (const key of FILTER_KEYS) {
    const value = controls[key].trim()
    if (value !== "") out.set(key, value)
  }
  if (controls.page > 1) out.set("page", String(controls.page))
  return out
}

// ---- event metadata --------------------------------------------------------------------------------------------------------------------------------------

/**
 * Keys that must never be shown. This is the backend's own list (FORBIDDEN_METADATA_KEY), applied again here: the backend refuses to write such a key and scrubs on
 * read, and this is the last line of defence if an old or hand-made row ever carried one.
 */
export const SENSITIVE_METADATA_KEY = /pass(word)?|secret|token|hash|credential|cookie|session/i

export interface MetadataEntry {
  key: string
  label: string
  value: string
}

const humaniseKey = (key: string): string => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase()
  return words === "" ? key : words.charAt(0).toUpperCase() + words.slice(1)
}

const formatValue = (value: string | number | boolean | null): string => (value === null ? "—" : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value))

/** The metadata entries that are safe to show: primitive values only, never a key that looks like a credential. Order is the backend's. */
export function safeMetadataEntries(metadata: Readonly<Record<string, unknown>> | null | undefined): MetadataEntry[] {
  if (metadata === null || metadata === undefined || typeof metadata !== "object" || Array.isArray(metadata)) return []
  return Object.entries(metadata).flatMap(([key, value]) => {
    if (SENSITIVE_METADATA_KEY.test(key)) return []
    if (value !== null && !["string", "number", "boolean"].includes(typeof value)) return []
    return [{ key, label: humaniseKey(key), value: formatValue(value as string | number | boolean | null) }]
  })
}

/** First 8 characters of a UUID, for tables (the full value is in the title and in the filters). */
export const shortId = (id: string): string => id.slice(0, 8)
