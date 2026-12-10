// The owner session cookie, as the backend names and sets it (timetable-backend src/config/security.ts):
//   production            -> __Host-owner_session  (HttpOnly, Secure, SameSite=Strict, Path=/, no Domain)
//   development and test  -> owner_session         (HttpOnly, SameSite=Lax, not Secure)
// The backend treats anything other than "development" or "test" (including an unset NODE_ENV) as production, and so does this module. The portal and the
// backend must therefore run in the same class of environment, or the proxy will look for a cookie the backend never set.
//
// Pure module: no framework imports, so it is shared by the proxy, the session helper and `src/proxy.ts`, and is testable with `node --test`.

const RELAXED_ENVIRONMENTS: ReadonlySet<string> = new Set(["development", "test"])

export const OWNER_COOKIE_NAME = "owner_session"
export const OWNER_COOKIE_NAME_SECURE = "__Host-owner_session"

export const ownerCookieName = (nodeEnv: string | undefined): string =>
  RELAXED_ENVIRONMENTS.has((nodeEnv ?? "").trim()) ? OWNER_COOKIE_NAME : OWNER_COOKIE_NAME_SECURE

// What a session token may look like. The backend issues 64 lowercase hex characters; this is deliberately a little wider so a token-format change on the
// backend does not silently break sign-in, while still refusing anything that could carry a delimiter or header-injection character.
const TOKEN_PATTERN = /^[A-Za-z0-9._~-]{16,256}$/

/** The value of the cookie called exactly `name` in a Cookie request header, or null (absent, malformed, or not a plausible token). First occurrence wins. */
export function readCookie(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=")
    if (separator === -1) continue
    if (part.slice(0, separator).trim() !== name) continue
    const value = part.slice(separator + 1).trim()
    return TOKEN_PATTERN.test(value) ? value : null
  }
  return null
}

/** Whether a Set-Cookie header line sets the cookie called exactly `name`. */
export const isSetCookieFor = (setCookie: string, name: string): boolean => setCookie.startsWith(`${name}=`)
