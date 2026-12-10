// Server-only configuration of the same-origin owner API proxy. Nothing here is ever sent to the browser: none of these variables may be prefixed NEXT_PUBLIC_.
//
//   PLATFORM_API_URL    the BACKEND origin the proxy forwards to, e.g. http://localhost:4000 or https://api.example.com. Fixed by the operator; a request can
//                       never choose or influence it.
//   PLATFORM_ADMIN_URL  the PUBLIC origin of THIS portal, as the browser sees it (scheme + host + port, no path). It must be the same string as the backend's
//                       PLATFORM_ADMIN_URL: the proxy accepts browser requests only from this origin and presents exactly this origin to the backend, whose
//                       CSRF check compares the two. The variable deliberately has the backend's name so one value is configured in both places.
//   PLATFORM_CLIENT_IP_HEADER / PLATFORM_TRUSTED_PROXY_HOPS   optional, see client-ip.ts.
//
// There are NO defaults, in any environment: a missing or malformed value makes the proxy answer 503 and the session check report "unavailable" (fail closed).
// The portal listens on port 3001 (package.json scripts) because that is the backend's own development default for PLATFORM_ADMIN_URL; .env.example documents it.

import { resolveClientIpConfig, type ClientIpConfig } from "./client-ip.ts"

export interface ProxyConfig {
  /** Backend origin (no trailing slash), e.g. "https://api.example.com". */
  upstreamOrigin: string
  /** This portal's public origin; also what is presented to the backend as `Origin`. */
  portalOrigin: string
  /** How to learn the real client address, or null when it cannot be determined safely. */
  clientIp: ClientIpConfig | null
}

export type ProxyConfigResult = { ok: true; config: ProxyConfig } | { ok: false; problems: string[] }

const RELAXED_ENVIRONMENTS: ReadonlySet<string> = new Set(["development", "test"])
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"])

/** A plain http(s) origin: no credentials, path, query or fragment. Returns the normalised origin or a problem text (which never echoes the value). */
function parseOrigin(name: string, raw: string | undefined, requireHttpsUnlessLoopback: boolean): { origin: string } | { problem: string } {
  const text = (raw ?? "").trim()
  if (text === "") return { problem: `${name} is not set` }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { problem: `${name} is not a valid URL` }
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { problem: `${name} must use http or https` }
  if (url.username !== "" || url.password !== "") return { problem: `${name} must not contain credentials` }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "" || text.includes("*")) return { problem: `${name} must be an origin only (no path, query, fragment or wildcard)` }
  if (requireHttpsUnlessLoopback && url.protocol !== "https:" && !LOOPBACK_HOSTS.has(url.hostname)) return { problem: `${name} must use https outside local development` }
  return { origin: url.origin }
}

export function loadProxyConfig(env: Record<string, string | undefined>): ProxyConfigResult {
  const strict = !RELAXED_ENVIRONMENTS.has((env.NODE_ENV ?? "").trim())
  const problems: string[] = []

  const upstream = parseOrigin("PLATFORM_API_URL", env.PLATFORM_API_URL, strict)
  const portal = parseOrigin("PLATFORM_ADMIN_URL", env.PLATFORM_ADMIN_URL, strict)
  if ("problem" in upstream) problems.push(upstream.problem)
  if ("problem" in portal) problems.push(portal.problem)

  const clientIp = resolveClientIpConfig(env)
  if (!clientIp.ok) problems.push(...clientIp.problems)

  if ("problem" in upstream || "problem" in portal || !clientIp.ok) return { ok: false, problems }
  return { ok: true, config: { upstreamOrigin: upstream.origin, portalOrigin: portal.origin, clientIp: clientIp.config } }
}
