import { z, type ZodType } from "zod"

/**
 * Browser client for the owner API. It only ever calls THIS portal's own /api/platform/* (the same-origin proxy), with `credentials: "same-origin"`: the owner
 * session is an HttpOnly cookie that scripts cannot read and this client never sees, stores or sends by hand. There is no backend URL in the browser.
 *
 * Errors are structured (`ApiError`) and carry the backend's own message, field-level validation errors and Retry-After. Secrets are never logged here; callers
 * must not put passwords or one-time credentials in error text either.
 */

export type ApiErrorKind =
  | "validation" // 400: field errors in `fieldErrors`
  | "unauthorized" // 401: no valid owner session (or, on login, wrong credentials)
  | "forbidden" // 403: refused, but the session is fine (origin, school access ...). NOT a sign-out
  | "not-found" // 404
  | "conflict" // 409
  | "rate-limited" // 429: see `retryAfterSeconds`
  | "server" // 5xx, including the proxy's own 502/503/504
  | "network" // the request never completed
  | "unexpected" // a reply that is not the documented envelope

export class ApiError extends Error {
  readonly status: number
  readonly kind: ApiErrorKind
  readonly code: string | undefined
  readonly fieldErrors: Record<string, string[]>
  readonly retryAfterSeconds: number | undefined

  constructor(init: { message: string; status: number; kind: ApiErrorKind; code?: string; fieldErrors?: Record<string, string[]>; retryAfterSeconds?: number }) {
    super(init.message)
    this.name = "ApiError"
    this.status = init.status
    this.kind = init.kind
    this.code = init.code
    this.fieldErrors = init.fieldErrors ?? {}
    this.retryAfterSeconds = init.retryAfterSeconds
  }
}

export interface ApiSuccess<T> {
  data: T
  message: string
  meta: Record<string, unknown> | undefined
}

const successEnvelope = z.object({
  success: z.literal(true),
  message: z.string(),
  data: z.unknown(),
  meta: z.record(z.string(), z.unknown()).optional(),
})

const errorEnvelope = z.object({
  message: z.string().optional(),
  code: z.string().optional(),
  errors: z.record(z.string(), z.unknown()).optional(),
})

export const PLATFORM_API_PREFIX = "/api/platform/"

/** The backend's stable reason for refusing an owner route while a temporary password is still in place. */
export const PASSWORD_CHANGE_REQUIRED_CODE = "PASSWORD_CHANGE_REQUIRED"

const kindForStatus = (status: number): ApiErrorKind => {
  if (status === 400) return "validation"
  if (status === 401) return "unauthorized"
  if (status === 403) return "forbidden"
  if (status === 404) return "not-found"
  if (status === 409) return "conflict"
  if (status === 429) return "rate-limited"
  return status >= 500 ? "server" : "unexpected"
}

const fallbackMessage = (kind: ApiErrorKind): string => {
  switch (kind) {
    case "validation": return "The request was not valid."
    case "unauthorized": return "Your session is not valid."
    case "forbidden": return "This request was refused."
    case "not-found": return "Not found."
    case "conflict": return "This conflicts with the current state."
    case "rate-limited": return "Too many requests. Try again later."
    case "server": return "The service is unavailable. Try again shortly."
    case "network": return "Could not reach the server. Check your connection and try again."
    default: return "Unexpected response from the server."
  }
}

/** Retry-After as whole seconds (delta-seconds or an HTTP date), or undefined. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | undefined {
  if (value === null) return undefined
  const text = value.trim()
  if (/^\d+$/.test(text)) return Number(text)
  const at = Date.parse(text)
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - now) / 1000))
}

function fieldErrorsOf(errors: Record<string, unknown> | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [field, value] of Object.entries(errors ?? {})) {
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) out[field] = value as string[]
  }
  return out
}

export interface RequestOptions<T> {
  /** Validates and types `data`. */
  schema: ZodType<T>
  body?: unknown
  query?: Record<string, string | number | boolean | undefined>
  signal?: AbortSignal
  /** Do not run the unauthorized handler for this call (sign-in itself, and sign-out, which handle 401 on their own). */
  suppressUnauthorizedHandler?: boolean
}

export interface ApiClientOptions {
  fetchImpl?: typeof fetch
  /** Called once per 401 from a call that did not suppress it. */
  onUnauthorized?: () => void
  /** Called once per 403 PASSWORD_CHANGE_REQUIRED: the owner holds a temporary password and the backend refuses everything but the password change. */
  onPasswordChangeRequired?: () => void
}

export function createApiClient({ fetchImpl, onUnauthorized, onPasswordChangeRequired }: ApiClientOptions = {}) {
  async function request<T>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, options: RequestOptions<T>): Promise<ApiSuccess<T>> {
    // A programming error, not a runtime condition: this client talks to the owner proxy and nothing else.
    if (!path.startsWith(PLATFORM_API_PREFIX) || path.includes("..") || path.includes("//") || path.includes("?")) {
      throw new Error(`Owner API paths must start with ${PLATFORM_API_PREFIX} and carry their query in options.query`)
    }

    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(options.query ?? {})) if (value !== undefined) params.set(key, String(value))
    const search = params.toString()

    const headers: Record<string, string> = { Accept: "application/json" }
    if (options.body !== undefined) headers["Content-Type"] = "application/json"

    let response: Response
    try {
      response = await (fetchImpl ?? fetch)(search ? `${path}?${search}` : path, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        credentials: "same-origin",
        cache: "no-store",
        signal: options.signal,
      })
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error
      throw new ApiError({ message: fallbackMessage("network"), status: 0, kind: "network" })
    }

    let payload: unknown = null
    try {
      payload = await response.json()
    } catch {
      // not JSON (an HTML error page from a platform in front of the portal, an empty body ...)
    }

    if (!response.ok) {
      const kind = kindForStatus(response.status)
      const parsed = errorEnvelope.safeParse(payload)
      const error = new ApiError({
        message: (parsed.success && parsed.data.message) || fallbackMessage(kind),
        status: response.status,
        kind,
        code: parsed.success ? parsed.data.code : undefined,
        fieldErrors: parsed.success ? fieldErrorsOf(parsed.data.errors) : {},
        retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")),
      })
      if (kind === "unauthorized" && !options.suppressUnauthorizedHandler) onUnauthorized?.()
      if (kind === "forbidden" && error.code === PASSWORD_CHANGE_REQUIRED_CODE) onPasswordChangeRequired?.()
      throw error
    }

    const envelope = successEnvelope.safeParse(payload)
    if (!envelope.success) throw new ApiError({ message: fallbackMessage("unexpected"), status: response.status, kind: "unexpected" })
    const data = options.schema.safeParse(envelope.data.data)
    if (!data.success) throw new ApiError({ message: fallbackMessage("unexpected"), status: response.status, kind: "unexpected", code: "RESPONSE_SHAPE" })
    return { data: data.data, message: envelope.data.message, meta: envelope.data.meta }
  }

  return {
    request,
    get: <T>(path: string, options: RequestOptions<T>) => request("GET", path, options),
    post: <T>(path: string, options: RequestOptions<T>) => request("POST", path, options),
    patch: <T>(path: string, options: RequestOptions<T>) => request("PATCH", path, options),
    put: <T>(path: string, options: RequestOptions<T>) => request("PUT", path, options),
    delete: <T>(path: string, options: RequestOptions<T>) => request("DELETE", path, options),
  }
}

/** A 401 from an ordinary call means the owner session ended (expired after 8 hours, revoked, or signed out elsewhere): leave through a full page load, which also drops every in-memory cache. */
export const LOGIN_EXPIRED_PATH = "/login?expired=1"

function redirectToLogin(): void {
  // A deliberate full page load (not router.push): it discards the client router cache, react-query data and any component state held for the ended session.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (typeof window !== "undefined" && window.location.pathname !== "/login") window.location.assign(LOGIN_EXPIRED_PATH)
}

/** Where an owner with a temporary password must go. */
export const CHANGE_PASSWORD_PATH = "/change-password"

function redirectToChangePassword(): void {
  // Same full page load as above, for the same reason. Not when already there (the password screen's own calls would loop).
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (typeof window !== "undefined" && window.location.pathname !== CHANGE_PASSWORD_PATH) window.location.assign(CHANGE_PASSWORD_PATH)
}

export type ApiClientInstance = ReturnType<typeof createApiClient>

export const api = createApiClient({ onUnauthorized: redirectToLogin, onPasswordChangeRequired: redirectToChangePassword })
