// The same-origin owner API proxy: the browser talks to this portal's own /api/platform/*, and this module forwards to the backend's /api/platform/*.
//
// Why a proxy at all: the owner session cookie is HttpOnly, SameSite=Strict and (in production) a host-only __Host- cookie, and the backend refuses state-changing
// owner requests whose Origin is not its PLATFORM_ADMIN_URL. Calling the backend from browser JavaScript on another origin cannot satisfy that; a same-origin
// proxy can, and the session token never becomes readable to page scripts.
//
// What it is NOT: a general proxy. The upstream is one fixed, operator-configured origin; only /api/platform/<safe segments> is reachable; only five methods;
// request headers are rebuilt from scratch (nothing is copied across); only the owner cookie crosses in either direction; only a short list of response headers
// comes back. The browser's Origin is VERIFIED against the portal's configured origin before the backend is shown the (identical) configured origin, so the
// backend's CSRF check keeps meaning something.
//
// Pure module on Web-standard Request/Response (no framework imports): the route file is a thin wrapper, and this is what the tests exercise.

import { loadProxyConfig, type ProxyConfig } from "./config.ts"
import { resolveClientIp } from "./client-ip.ts"
import { isSetCookieFor, ownerCookieName, readCookie } from "./owner-cookie.ts"
import { deadline } from "./timeout.ts"

export const ALLOWED_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const
const STATE_CHANGING: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH", "DELETE"])

export const UPSTREAM_PREFIX = "/api/platform/"
const MAX_SEGMENTS = 8
const MAX_QUERY_LENGTH = 2048
const MAX_BODY_BYTES = 64 * 1024
const DEFAULT_TIMEOUT_MS = 15_000
// A segment is a plain slug or UUID. No dots (so no "." or ".."), no slashes, no percent signs, nothing that needs decoding.
const SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/

export interface ProxyDeps {
  /** Process environment (or a test double). */
  env: Record<string, string | undefined>
  /** Replaceable for tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

/** The proxy's own errors use the backend's error envelope, so the browser client parses one shape. */
function problem(status: number, message: string, code: string, extra?: Record<string, string>): Response {
  return new Response(JSON.stringify({ success: false, message, code }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra },
  })
}

/** The backend path for the requested segments, or null when anything about it is not a plain /api/platform/<slug>/... path. */
export function resolveUpstreamPath(requestUrl: string, segments: readonly string[] | undefined): string | null {
  if (!segments || segments.length === 0 || segments.length > MAX_SEGMENTS) return null
  if (!segments.every((segment) => SEGMENT_PATTERN.test(segment))) return null

  let rawPath: string
  try {
    rawPath = new URL(requestUrl).pathname
  } catch {
    return null
  }
  // No legitimate owner-API path contains a percent sign or a backslash: refuse every encoded dot, slash, backslash or NUL before it can be decoded anywhere.
  if (rawPath.includes("%") || rawPath.includes("\\")) return null

  const built = `${UPSTREAM_PREFIX}${segments.join("/")}`
  // The decoded segments and the URL the browser actually requested must describe the same path.
  if (rawPath.replace(/\/$/, "") !== built) return null
  return built
}

/** Fixed-origin guarantee: the final URL is built from the configured origin and must still be on it, under the owner namespace. */
function buildUpstreamUrl(config: ProxyConfig, path: string, search: string): URL | null {
  try {
    const url = new URL(`${path}${search}`, config.upstreamOrigin)
    if (url.origin !== config.upstreamOrigin || !url.pathname.startsWith(UPSTREAM_PREFIX)) return null
    return url
  } catch {
    return null
  }
}

/**
 * CSRF / origin check on the BROWSER's request. State-changing methods must carry an Origin equal to the portal's configured origin: a missing, "null" or
 * different Origin is refused (there is deliberately no Host/Referer fallback). Sec-Fetch-Site, when a browser sends it, can only make the check STRICTER (it must
 * be same-origin); it never substitutes for the Origin comparison. Safe methods are refused only when a browser says outright that they are cross-origin.
 */
export function isAllowedBrowserOrigin(headers: Headers, method: string, portalOrigin: string): boolean {
  const origin = headers.get("origin")
  const site = headers.get("sec-fetch-site")
  if (STATE_CHANGING.has(method)) {
    if (origin === null || origin !== portalOrigin) return false
    return site === null || site === "same-origin"
  }
  if (origin !== null && origin !== portalOrigin) return false
  return site === null || site === "same-origin" || site === "none"
}

/** The request body, or null when it exceeds the limit. Owner API bodies are tiny JSON documents. */
async function readBody(request: Request): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length") ?? "0")
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null
  if (request.body === null) return new Uint8Array(0)

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

/** Handle one proxied request. `segments` is the catch-all route parameter (what follows /api/platform/). */
export async function handlePlatformProxy(request: Request, segments: readonly string[] | undefined, deps: ProxyDeps): Promise<Response> {
  const method = request.method.toUpperCase()
  if (!(ALLOWED_METHODS as readonly string[]).includes(method)) {
    return problem(405, "Method not allowed", "PROXY_METHOD_NOT_ALLOWED", { Allow: ALLOWED_METHODS.join(", ") })
  }

  const loaded = loadProxyConfig(deps.env)
  if (!loaded.ok) {
    // Variable NAMES only: never a value.
    console.error(`[platform-proxy] not configured: ${loaded.problems.join("; ")}`)
    return problem(503, "The platform API is not configured.", "PROXY_NOT_CONFIGURED")
  }
  const { config } = loaded

  const path = resolveUpstreamPath(request.url, segments)
  if (path === null) return problem(404, "Not found", "PROXY_PATH_NOT_ALLOWED")

  const search = new URL(request.url).search
  if (search.length > MAX_QUERY_LENGTH) return problem(414, "Query string too long", "PROXY_QUERY_TOO_LONG")
  const upstreamUrl = buildUpstreamUrl(config, path, search)
  if (upstreamUrl === null) return problem(404, "Not found", "PROXY_PATH_NOT_ALLOWED")

  if (!isAllowedBrowserOrigin(request.headers, method, config.portalOrigin)) {
    return problem(403, "Request origin is not allowed", "PROXY_ORIGIN_NOT_ALLOWED")
  }

  // Request headers are built from scratch: nothing from the browser is copied except the one owner cookie and, for a body, the fact that it is JSON.
  const cookieName = ownerCookieName(deps.env.NODE_ENV)
  const headers = new Headers({ Accept: "application/json", "User-Agent": "timetable-admin-proxy" })

  let body: Uint8Array | undefined
  if (method !== "GET") {
    const read = await readBody(request)
    if (read === null) return problem(413, "Request body too large", "PROXY_BODY_TOO_LARGE")
    if (read.byteLength > 0) {
      const contentType = request.headers.get("content-type") ?? ""
      if (!/^application\/json(\s*;|$)/i.test(contentType)) return problem(415, "Request body must be JSON", "PROXY_UNSUPPORTED_MEDIA_TYPE")
      headers.set("Content-Type", "application/json")
      body = read
    }
  }

  const token = readCookie(request.headers.get("cookie"), cookieName)
  if (token !== null) headers.set("Cookie", `${cookieName}=${token}`)
  // The backend compares this with ITS PLATFORM_ADMIN_URL. It is the configured value, never the browser's header, and is sent only where the backend checks it.
  if (STATE_CHANGING.has(method)) headers.set("Origin", config.portalOrigin)
  const clientIp = resolveClientIp(request.headers, config.clientIp)
  if (clientIp !== null) headers.set("X-Forwarded-For", clientIp)

  const fetchImpl = deps.fetchImpl ?? fetch
  const limit = deadline(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  let upstream: Response
  let upstreamBody: ArrayBuffer | null = null
  try {
    upstream = await fetchImpl(upstreamUrl, {
      method,
      headers,
      body: body as BodyInit | undefined,
      redirect: "manual", // a redirect from the backend is never followed
      cache: "no-store",
      signal: limit.signal,
    })
    const noBody = upstream.status === 204 || upstream.status === 205 || upstream.status === 304
    if (!noBody && !(upstream.status >= 300 && upstream.status < 400)) upstreamBody = await upstream.arrayBuffer()
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
    // Method and failure class only: no URL, header, cookie or body.
    console.error(`[platform-proxy] upstream ${timedOut ? "timeout" : "unreachable"} (${method})`)
    return timedOut ? problem(504, "The platform API did not respond in time.", "PROXY_UPSTREAM_TIMEOUT") : problem(502, "The platform API is unreachable.", "PROXY_UPSTREAM_UNAVAILABLE")
  } finally {
    limit.clear()
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    return problem(502, "The platform API returned an unexpected response.", "PROXY_UPSTREAM_REDIRECT")
  }

  // Response headers: an allowlist. The status and body are the backend's, untouched.
  const responseHeaders = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" })
  const contentType = upstream.headers.get("content-type")
  if (contentType !== null) responseHeaders.set("Content-Type", contentType)
  const retryAfter = upstream.headers.get("retry-after")
  if (retryAfter !== null) responseHeaders.set("Retry-After", retryAfter)
  const truncated = upstream.headers.get("x-result-truncated")
  if (truncated !== null) responseHeaders.set("X-Result-Truncated", truncated)
  // Set-Cookie: each header line separately and byte-for-byte (the attributes are the backend's: nothing is rewritten), but only for the owner cookie. This
  // portal's origin can never be given another cookie by the upstream.
  for (const line of upstream.headers.getSetCookie()) {
    if (isSetCookieFor(line, cookieName)) responseHeaders.append("Set-Cookie", line)
  }

  return new Response(upstreamBody, { status: upstream.status, headers: responseHeaders })
}
