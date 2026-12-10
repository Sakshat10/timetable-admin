import { LOGIN_EXPIRED_PATH } from "../api/client.ts"

// Where the owner is sent after a session ends, and the notice the sign-in page shows for each. Pure module: shared by the password screen, the sign-in page and
// the tests. The reason travels as a query parameter (never a password, a token or anything else about the owner).

/** The backend confirmed a password change (or that another request changed it): it revoked every session and cleared the cookie. */
export const LOGIN_PATH_PASSWORD_CHANGED = "/login?changed=1"
/** A password change whose outcome could not be confirmed, and the session is gone: either password may be the right one. */
export const LOGIN_PATH_PASSWORD_CHANGE_UNKNOWN = "/login?changed=maybe"
/** The session ended (expired after 8 hours, revoked, signed out elsewhere, inactive owner). */
export const LOGIN_PATH_SESSION_ENDED = LOGIN_EXPIRED_PATH

export function loginNotice(params: URLSearchParams): string | null {
  const changed = params.get("changed")
  if (changed === "1") return "Your password was changed and every session was signed out. Sign in with your new password."
  if (changed === "maybe") return "Your session has ended. If your password was changed, sign in with the new one; otherwise use your current password."
  if (params.get("expired") === "1") return "Your session has ended. Sign in again to continue."
  return null
}
