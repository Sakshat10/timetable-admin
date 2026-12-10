import type { OwnerSession } from "../platform-proxy/session.ts"

/**
 * What a page that shows real school data does with the result of the backend's session check:
 * - render: the backend confirmed the owner, so the page's content may be produced;
 * - login: no session, or the backend rejected it (expired, revoked, signed out elsewhere, inactive owner): redirect, and produce nothing;
 * - change-password: the session is valid but the owner holds a temporary password (recovered by an operator): the backend refuses every owner route but
 *   /me, change-password and logout, so the portal sends them to the password screen and renders nothing else;
 * - hold: the backend could not answer. That is not "signed out", and it is not "signed in" either, so produce nothing.
 * Only an `authenticated` owner with no pending password change ever renders: a cookie being present proves nothing.
 */
export type GateOutcome = "render" | "login" | "hold" | "change-password"

export function gateOutcome(session: OwnerSession): GateOutcome {
  if (session.status === "authenticated") return session.owner.mustChangePassword ? "change-password" : "render"
  if (session.status === "unauthenticated") return "login"
  return "hold"
}
