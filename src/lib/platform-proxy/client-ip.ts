// Client address forwarding.
//
// The backend rate-limits owner login per client address (10 failed attempts per address per 15 minutes) and per e-mail. Behind this proxy the backend's TCP peer
// is the portal's server, so without help every sign-in attempt in the world appears to come from ONE address. The proxy can pass the real address on, but only
// if it knows where a TRUSTED value lives: any header a browser can set is attacker-controlled unless the hosting platform overwrites it.
//
// So nothing is forwarded by default. The operator opts in by naming the one header their platform sets itself:
//
//   PLATFORM_CLIENT_IP_HEADER=x-real-ip | cf-connecting-ip | true-client-ip | fly-client-ip | x-vercel-forwarded-for | x-forwarded-for
//   PLATFORM_TRUSTED_PROXY_HOPS=<n>      required with x-forwarded-for: how many trusted proxies append to it in front of this app; the address that the
//                                        outermost trusted proxy saw is the n-th entry from the RIGHT. Entries to its left are client-supplied and ignored.
//
// Only a syntactically valid IP address is ever forwarded (as X-Forwarded-For with exactly one entry). A browser-supplied X-Forwarded-For is never copied.
// For the backend to honour it, set the backend's TRUST_PROXY to this portal's egress address/CIDR: it must NOT be trusted from anywhere else.

import { isIP } from "node:net"

const SINGLE_VALUE_HEADERS: ReadonlySet<string> = new Set(["x-real-ip", "cf-connecting-ip", "true-client-ip", "fly-client-ip", "x-vercel-forwarded-for"])
const MAX_HOPS = 10

export type ClientIpConfig = { header: string; hops: number | null }
export type ClientIpConfigResult = { ok: true; config: ClientIpConfig | null } | { ok: false; problems: string[] }

export function resolveClientIpConfig(env: Record<string, string | undefined>): ClientIpConfigResult {
  const header = (env.PLATFORM_CLIENT_IP_HEADER ?? "").trim().toLowerCase()
  const hopsRaw = (env.PLATFORM_TRUSTED_PROXY_HOPS ?? "").trim()

  if (header === "") {
    return hopsRaw === "" ? { ok: true, config: null } : { ok: false, problems: ["PLATFORM_TRUSTED_PROXY_HOPS is set without PLATFORM_CLIENT_IP_HEADER"] }
  }
  if (header === "x-forwarded-for") {
    if (!/^\d+$/.test(hopsRaw) || Number(hopsRaw) < 1 || Number(hopsRaw) > MAX_HOPS) {
      return { ok: false, problems: [`PLATFORM_TRUSTED_PROXY_HOPS must be a whole number from 1 to ${MAX_HOPS} when PLATFORM_CLIENT_IP_HEADER is x-forwarded-for`] }
    }
    return { ok: true, config: { header, hops: Number(hopsRaw) } }
  }
  if (!SINGLE_VALUE_HEADERS.has(header)) return { ok: false, problems: ["PLATFORM_CLIENT_IP_HEADER is not one of the supported headers"] }
  if (hopsRaw !== "") return { ok: false, problems: ["PLATFORM_TRUSTED_PROXY_HOPS applies only to x-forwarded-for"] }
  return { ok: true, config: { header, hops: null } }
}

/** The client's address as the trusted header states it, or null when it is absent, malformed, or cannot be trusted (then nothing is forwarded). */
export function resolveClientIp(headers: Headers, config: ClientIpConfig | null): string | null {
  if (config === null) return null
  const raw = headers.get(config.header)
  if (raw === null) return null

  if (config.hops === null) {
    const candidate = raw.trim()
    return isIP(candidate) !== 0 ? candidate : null
  }

  const entries = raw.split(",").map((entry) => entry.trim())
  const index = entries.length - config.hops
  if (index < 0) return null // fewer entries than trusted proxies: the chain is not what the operator described
  const candidate = entries[index] ?? ""
  return isIP(candidate) !== 0 ? candidate : null
}
