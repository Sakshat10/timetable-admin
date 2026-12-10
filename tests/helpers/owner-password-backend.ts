// A stateful stand-in for the backend's owner authentication, behaving as timetable-backend's platform-auth module documents it (routes, request and response shapes,
// status codes and error `code`s were read from its source, platform-auth.routes.ts / .controller.ts / .schema.ts / platform-owner.service.ts and
// platform-owner-auth.middleware.ts). Nothing here talks to a real backend or database.
//
// What it reproduces:
//  - GET  /me: the owner, with `mustChangePassword`; 401 without a live session.
//  - POST /change-password: Origin check (403), session (401), a limit of 5 requests per owner that counts EVERY request (429 + Retry-After), strict body, the owner
//    policy (400 with `errors.newPassword`), a wrong current password (400 with `errors.currentPassword`), a new password equal to the current one (400), and on
//    success: the hash replaced, `mustChangePassword` cleared, EVERY session revoked (this one too), the cookie cleared, `devicesSignedOut` reported.
//  - while `mustChangePassword` is true, every other owner route (except /me, change-password and logout) answers 403 with code PASSWORD_CHANGE_REQUIRED.
// Test switches (`loseResponse`, `failWith`) let a test simulate the network failing around a request without changing what the backend did.

import { OWNER_TOKEN, type Recorded, type Reply, type Responder } from "./mock-backend.ts"

export const OWNER_EMAIL = "owner@example.com"
export const OWNER_ID = "11111111-1111-4111-8111-111111111111"
export const CHANGE_LIMIT = 5

export interface OwnerState {
  password: string
  mustChangePassword: boolean
  /** The tokens of the sessions that are live. */
  sessions: Set<string>
  /** Every change-password request that got past authentication (the backend counts all of them). */
  changeRequests: number
  /** When set, the change is APPLIED but the reply is replaced by this status (a gateway answering for a backend whose answer was lost). */
  loseResponse?: { status: number; raw?: string }
  /** When set, the request is NOT applied and this status is returned instead (the backend never saw it). */
  failWith?: { status: number; headers?: Record<string, string> }
}

export const newOwnerState = (overrides: Partial<OwnerState> = {}): OwnerState => ({
  password: "Correct-Horse-1",
  mustChangePassword: false,
  sessions: new Set([OWNER_TOKEN]),
  changeRequests: 0,
  ...overrides,
})

const COOKIE_CLEAR = (name: string) => `${name}=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Strict`
const fail = (status: number, message: string, extra: Record<string, unknown> = {}, headers?: Record<string, string>): Reply => ({ status, headers: headers ?? {}, body: { success: false, message, ...extra } })

/** The backend's owner password policy: 12-100 characters, an uppercase letter, a lowercase letter and a digit. */
export function policyProblems(password: string): string[] {
  const problems: string[] = []
  if (password.length < 12) problems.push("Password must be at least 12 characters")
  if (password.length > 100) problems.push("Password must not exceed 100 characters")
  if (!/[A-Z]/.test(password)) problems.push("Password must contain at least one uppercase letter")
  if (!/[a-z]/.test(password)) problems.push("Password must contain at least one lowercase letter")
  if (!/[0-9]/.test(password)) problems.push("Password must contain at least one number")
  return problems
}

export function ownerPasswordResponder(cookie: string, adminOrigin: string, state: OwnerState): Responder {
  return (request: Recorded): Reply => {
    const sent = String(request.headers.cookie ?? "")
    const token = sent.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${cookie}=`))?.slice(cookie.length + 1)
    const signedIn = token !== undefined && state.sessions.has(token)
    const route = `${request.method} ${request.url.split("?")[0]}`
    const stateChanging = request.method !== "GET"

    if (route === "POST /api/platform/auth/login") {
      if (request.headers.origin !== adminOrigin) return fail(403, "Request origin is not allowed")
      const { email, password } = JSON.parse(request.body || "{}") as { email?: string; password?: string }
      if (email !== OWNER_EMAIL || password !== state.password) return fail(401, "Invalid email or password")
      state.sessions.add(OWNER_TOKEN)
      return {
        status: 200,
        headers: { "Set-Cookie": `${cookie}=${OWNER_TOKEN}; Max-Age=28800; Path=/; HttpOnly; Secure; SameSite=Strict` },
        // The login reply does not carry the restriction (the backend: "unchanged contract"): it shows on /me and as a 403 on other routes.
        body: { success: true, message: "Login successful", data: { id: OWNER_ID, email: OWNER_EMAIL, name: "Test Owner", lastLoginAt: null } },
      }
    }

    // Everything else needs a live session and, for state-changing methods, the console Origin.
    if (stateChanging && request.headers.origin !== adminOrigin) return fail(403, "Request origin is not allowed")
    if (!signedIn) return fail(401, token ? "Invalid or expired session" : "Authentication required")

    const allowedWhileRestricted = ["GET /api/platform/auth/me", "POST /api/platform/auth/change-password", "POST /api/platform/auth/logout"]
    if (state.mustChangePassword && !allowedWhileRestricted.includes(route)) {
      return fail(403, "You must change your temporary password before using the owner console", { code: "PASSWORD_CHANGE_REQUIRED" })
    }

    if (route === "GET /api/platform/auth/me") {
      return { status: 200, body: { success: true, message: "Owner retrieved successfully", data: { id: OWNER_ID, email: OWNER_EMAIL, name: "Test Owner", mustChangePassword: state.mustChangePassword } } }
    }

    if (route === "POST /api/platform/auth/logout") {
      state.sessions.delete(token!)
      return { status: 200, headers: { "Set-Cookie": COOKIE_CLEAR(cookie) }, body: { success: true, message: "Logout successful", data: null } }
    }

    if (route === "POST /api/platform/auth/change-password") {
      if (state.failWith) return fail(state.failWith.status, "The service is unavailable", {}, state.failWith.headers)
      state.changeRequests += 1
      if (state.changeRequests > CHANGE_LIMIT) return fail(429, "Too many requests. Please try again later.", {}, { "Retry-After": "600" })

      let body: Record<string, unknown>
      try {
        body = JSON.parse(request.body || "{}") as Record<string, unknown>
      } catch {
        return fail(400, "Validation failed")
      }
      const keys = Object.keys(body).sort().join(",")
      if (keys !== "currentPassword,newPassword" || typeof body.currentPassword !== "string" || typeof body.newPassword !== "string" || body.currentPassword === "") {
        return fail(400, "Validation failed", { errors: { _: ["Unrecognized or missing field"] } })
      }
      const problems = policyProblems(body.newPassword)
      if (problems.length > 0) return fail(400, "Validation failed", { errors: { newPassword: problems } })
      if (body.currentPassword !== state.password) return fail(400, "Validation failed", { errors: { currentPassword: ["Current password is incorrect"] } })
      if (body.newPassword === state.password) return fail(400, "Validation failed", { errors: { newPassword: ["New password must be different from the current password"] } })

      state.password = body.newPassword
      state.mustChangePassword = false
      const devicesSignedOut = state.sessions.size
      state.sessions.clear()
      if (state.loseResponse) return state.loseResponse.raw !== undefined ? { status: state.loseResponse.status, raw: state.loseResponse.raw } : fail(state.loseResponse.status, "Bad gateway")
      return {
        status: 200,
        headers: { "Set-Cookie": COOKIE_CLEAR(cookie), "Cache-Control": "no-store" },
        body: { success: true, message: "Password changed. Every session was signed out: sign in again with the new password", data: { devicesSignedOut } },
      }
    }

    if (route === "GET /api/platform/schools") return { status: 200, body: { success: true, message: "ok", data: [] } }
    return fail(404, "Route not found")
  }
}
