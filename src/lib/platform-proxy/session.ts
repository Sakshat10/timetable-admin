// Server-side session restoration: ask the backend who the owner cookie belongs to (GET /api/platform/auth/me).
//
// Pure module (no framework imports); the Next.js wrapper that reads the request cookie lives in src/lib/auth/session.ts. The backend is the only authority: a
// cookie that is present proves nothing, so every decision here is the backend's answer. Never cached, never shared between requests or users.

import { loadProxyConfig } from "./config.ts"
import { ownerCookieName } from "./owner-cookie.ts"
import { deadline } from "./timeout.ts"

export interface OwnerIdentity {
  id: string
  email: string
  name: string
  /** True while the owner holds a TEMPORARY password (set by the operator recovery CLI): the backend then refuses every owner route except /me, change-password and logout. */
  mustChangePassword: boolean
}

export type OwnerSession =
  | { status: "authenticated"; owner: OwnerIdentity }
  /** No cookie, or the backend rejected it (missing, invalid, expired, revoked, or an inactive owner). */
  | { status: "unauthenticated" }
  /** The backend could not give an answer (not configured, unreachable, unexpected reply): NOT the same as signed out. */
  | { status: "unavailable" }

const SESSION_TIMEOUT_MS = 8_000

function readOwner(payload: unknown): OwnerIdentity | null {
  if (typeof payload !== "object" || payload === null) return null
  const { success, data } = payload as { success?: unknown; data?: unknown }
  if (success !== true || typeof data !== "object" || data === null) return null
  const { id, email, name, mustChangePassword } = data as Record<string, unknown>
  if (typeof id !== "string" || typeof email !== "string" || typeof name !== "string") return null
  // The documented field is a boolean. Only an explicit `false` (or, for a backend that predates the field, its absence) means "no restriction"; any other value is
  // treated as "must change", which only ever sends the owner to the password screen: the backend enforces the restriction itself either way.
  return { id, email, name, mustChangePassword: mustChangePassword === undefined || mustChangePassword === false ? false : true }
}

export async function fetchOwnerSession(
  token: string | null,
  deps: { env: Record<string, string | undefined>; fetchImpl?: typeof fetch; timeoutMs?: number }
): Promise<OwnerSession> {
  if (token === null || token === "") return { status: "unauthenticated" }

  const loaded = loadProxyConfig(deps.env)
  if (!loaded.ok) {
    console.error(`[platform-session] not configured: ${loaded.problems.join("; ")}`)
    return { status: "unavailable" }
  }

  const fetchImpl = deps.fetchImpl ?? fetch
  const limit = deadline(deps.timeoutMs ?? SESSION_TIMEOUT_MS)
  try {
    const response = await fetchImpl(new URL("/api/platform/auth/me", loaded.config.upstreamOrigin), {
      method: "GET",
      headers: { Accept: "application/json", Cookie: `${ownerCookieName(deps.env.NODE_ENV)}=${token}`, "User-Agent": "timetable-admin-proxy" },
      redirect: "manual",
      cache: "no-store",
      signal: limit.signal,
    })
    if (response.status === 401) return { status: "unauthenticated" }
    if (response.status !== 200) return { status: "unavailable" }
    const owner = readOwner(await response.json().catch(() => null))
    return owner ? { status: "authenticated", owner } : { status: "unavailable" }
  } catch {
    return { status: "unavailable" }
  } finally {
    limit.clear()
  }
}
