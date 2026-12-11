// React Query keys and policy for owner-specific school data. Pure (no React import) so it is unit-tested.
//
// What must never be in a query cache: the temporary password (creation does not use a query or a mutation at all), a session token (the browser never holds one) or
// anything for a different owner session (the cache is cleared on sign-out and a 401 leaves through a full page load).

import type { QueryClient } from "@tanstack/react-query"
import type { AuditListParams } from "../api/audit.ts"
import type { SchoolListParams } from "../api/schools.ts"

// Everything under ["platform", "schools"] is one family: a school's list rows, details, subscription and administrators all come from the same records, so one
// invalidation of `schoolKeys.all` refreshes every view of them.
export const schoolKeys = {
  all: ["platform", "schools"] as const,
  list: (params: SchoolListParams) => ["platform", "schools", "list", params] as const,
  detail: (id: string) => ["platform", "schools", "detail", id] as const,
  subscription: (id: string) => ["platform", "schools", "subscription", id] as const,
  admins: (id: string) => ["platform", "schools", "admins", id] as const,
  admin: (id: string, adminId: string) => ["platform", "schools", "admin", id, adminId] as const,
  /** The school's registration invitation STATUS (never the code: generating one is a plain request, kept in component state only). */
  invitation: (id: string) => ["platform", "schools", "invitation", id] as const,
}

/** Platform-wide aggregates, the audit trail and the health check each get their own family. */
export const ownerKeys = {
  analyticsAll: ["platform", "analytics"] as const,
  analytics: (months: number) => ["platform", "analytics", months] as const,
  auditAll: ["platform", "audit"] as const,
  audit: (params: AuditListParams) => ["platform", "audit", params] as const,
  health: ["platform", "health"] as const,
}

export type OwnerDataScope = "schools" | "analytics" | "audit"

/** A change to a school's status or subscription alters the school and subscription counts, and always adds an audit event. */
export const AFTER_SCHOOL_CHANGE: readonly OwnerDataScope[] = ["schools", "analytics", "audit"]
/** A change to an administrator alters that school's records and adds an audit event; it does not move any platform count. */
export const AFTER_ADMIN_CHANGE: readonly OwnerDataScope[] = ["schools", "audit"]

const SCOPE_KEYS: Readonly<Record<OwnerDataScope, readonly string[]>> = {
  schools: schoolKeys.all,
  analytics: ownerKeys.analyticsAll,
  audit: ownerKeys.auditAll,
}

/** Marks the affected data stale (and fetches again whatever is on screen) after a successful change. Never writes data into the cache by hand. */
export function invalidateOwnerData(queryClient: Pick<QueryClient, "invalidateQueries">, scopes: readonly OwnerDataScope[]): Promise<void[]> {
  return Promise.all(scopes.map((scope) => queryClient.invalidateQueries({ queryKey: [...SCOPE_KEYS[scope]] })))
}

/** Owner data is never treated as fresh: a visit to a page asks the backend again. (The proxy answers `no-store` regardless.) */
export const OWNER_DATA_STALE_MS = 0
/** How long an unused result is kept in memory before it is dropped. */
export const OWNER_DATA_GC_MS = 5 * 60_000

/** Retry only what can succeed on a second try: a lost connection or a 5xx, once. A refusal (400/401/403/404/409/429) will repeat, so it is shown at once. */
export function shouldRetryOwnerQuery(failureCount: number, error: unknown): boolean {
  const kind = typeof error === "object" && error !== null ? (error as { kind?: unknown }).kind : undefined
  return failureCount < 1 && (kind === "network" || kind === "server")
}

/** The options every owner query shares: never treated as fresh, dropped from memory after a few minutes, and a refusal is shown at once. */
export const OWNER_QUERY_OPTIONS = { staleTime: OWNER_DATA_STALE_MS, gcTime: OWNER_DATA_GC_MS, retry: shouldRetryOwnerQuery } as const
