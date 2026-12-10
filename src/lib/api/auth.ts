import { z } from "zod"
import { ApiError, api, type ApiClientInstance } from "./client.ts"

// The owner authentication calls. The password travels only in the request body to the same-origin proxy; it is never logged, cached or kept in state here.

export const ownerProfileSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  lastLoginAt: z.string().nullable().optional(),
})
export type OwnerProfile = z.infer<typeof ownerProfileSchema>

/** GET /api/platform/auth/me. `mustChangePassword` is true while the owner holds a temporary password set by the operator recovery CLI. */
export const ownerMeSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  mustChangePassword: z.boolean(),
})
export type OwnerMe = z.infer<typeof ownerMeSchema>

/** POST /api/platform/auth/change-password. `devicesSignedOut` is how many sessions the backend revoked, this one included. */
export const changePasswordResultSchema = z.object({ devicesSignedOut: z.number().int().nonnegative() })
export type ChangePasswordResult = z.infer<typeof changePasswordResultSchema>

export interface ChangePasswordRequest {
  currentPassword: string
  newPassword: string
}

/**
 * The owner authentication calls. Every one suppresses the generic "session ended" redirect: sign-in handles its own 401 (wrong credentials), and the password screen
 * decides for itself what a 401 means (an ended session) so it can say so and never loses what the owner is looking at without a word.
 */
export function createOwnerAuthApi(client: ApiClientInstance) {
  return {
    /** POST /api/platform/auth/login. A 401 here means wrong credentials (the backend answers identically for an unknown e-mail, a wrong password and an inactive owner), so it must not trigger the session-expired redirect. */
    login: (credentials: { email: string; password: string }) =>
      client.post("/api/platform/auth/login", { schema: ownerProfileSchema, body: credentials, suppressUnauthorizedHandler: true }),
    /** POST /api/platform/auth/logout. Resolves only when the backend confirmed it. */
    logout: () => client.post("/api/platform/auth/logout", { schema: z.null(), suppressUnauthorizedHandler: true }),
    /** GET /api/platform/auth/me. Allowed even while a password change is pending. */
    me: () => client.get("/api/platform/auth/me", { schema: ownerMeSchema, suppressUnauthorizedHandler: true }),
    /**
     * POST /api/platform/auth/change-password. On success the backend has revoked EVERY session of the owner, this one included, and cleared the cookie: the caller must
     * leave through the sign-in page. The passwords travel only in this request body.
     */
    changePassword: (request: ChangePasswordRequest) =>
      client.post("/api/platform/auth/change-password", { schema: changePasswordResultSchema, body: request, suppressUnauthorizedHandler: true }),
  }
}

const ownerAuth = createOwnerAuthApi(api)
export const loginOwner = ownerAuth.login
export const logoutOwner = ownerAuth.logout
export const getOwnerMe = ownerAuth.me
export const changeOwnerPassword = ownerAuth.changePassword

/** What the password screen does with a failed change request. */
export type PasswordChangeFailure =
  /** The backend refused the input (400): messages for the fields they belong to, or a general one. */
  | { type: "fields"; currentPassword: string | undefined; newPassword: string | undefined; message: string | undefined }
  /** 401: the session is gone (expired, revoked, signed out elsewhere, inactive owner). Nothing was changed. */
  | { type: "session-ended" }
  /** 409: another request changed the password first, which also revoked every session. */
  | { type: "changed-elsewhere" }
  /** 429: too many change requests (5 per 15 minutes). Nothing was changed. */
  | { type: "rate-limited"; message: string }
  /** 403 (origin or security settings): refused, session intact, nothing changed. */
  | { type: "refused"; message: string }
  /** The outcome is unknown: the request may or may not have been applied (no answer, a gateway error, an unreadable reply). Never retried blindly. */
  | { type: "uncertain" }

export function classifyPasswordChangeFailure(error: unknown): PasswordChangeFailure {
  if (!(error instanceof ApiError)) return { type: "uncertain" }
  switch (error.kind) {
    case "validation":
      return {
        type: "fields",
        currentPassword: error.fieldErrors.currentPassword?.[0],
        newPassword: error.fieldErrors.newPassword?.[0],
        message: error.fieldErrors.currentPassword || error.fieldErrors.newPassword ? undefined : error.message,
      }
    case "unauthorized":
      return { type: "session-ended" }
    case "conflict":
      return { type: "changed-elsewhere" }
    case "rate-limited": {
      const seconds = error.retryAfterSeconds
      if (seconds === undefined) return { type: "rate-limited", message: "Too many password change attempts. Wait a few minutes and try again." }
      const minutes = Math.max(1, Math.ceil(seconds / 60))
      return { type: "rate-limited", message: `Too many password change attempts. Try again in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}.` }
    }
    case "forbidden":
      return { type: "refused", message: "The request was refused by the server's security settings. Reload the page and try again." }
    default:
      // network, server (including a gateway 502/503/504), not-found and unexpected: the request may have reached the backend and been applied.
      return { type: "uncertain" }
  }
}

/**
 * After an UNCERTAIN password change (no answer, a gateway error, an unreadable reply), find out what happened without sending the change again. A successful change
 * revokes every session of the owner, so asking "who am I" settles it:
 * - the session still works: the change was NOT applied, and it is safe to try again;
 * - 401: the session is gone. Either the change was applied or the session ended for another reason; the owner must sign in again, and which password to use
 *   cannot be told from here;
 * - anything else (still no answer): still unknown.
 */
export type PasswordChangeOutcome = "unchanged" | "session-ended" | "unknown"

export async function checkPasswordChangeOutcome(me: () => Promise<unknown>): Promise<PasswordChangeOutcome> {
  try {
    await me()
    return "unchanged"
  } catch (error) {
    return error instanceof ApiError && error.kind === "unauthorized" ? "session-ended" : "unknown"
  }
}

/** The message shown for a failed sign-in. Deliberately generic for 401: the backend does not say whether the e-mail, the password or the account was the problem, and neither does this form. */
export function describeLoginFailure(error: unknown): string {
  if (!(error instanceof ApiError)) return "Something went wrong. Please try again."
  switch (error.kind) {
    case "unauthorized":
      return "Invalid email or password."
    case "rate-limited": {
      const seconds = error.retryAfterSeconds
      if (seconds === undefined) return "Too many failed attempts. Please wait a few minutes and try again."
      const minutes = Math.max(1, Math.ceil(seconds / 60))
      return `Too many failed attempts. Try again in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`
    }
    case "forbidden":
      return "Sign-in was blocked by the server's security settings. Contact the platform administrator."
    case "network":
      return "Could not reach the server. Check your connection and try again."
    case "server":
      return "The sign-in service is unavailable. Please try again shortly."
    default:
      return "Sign-in failed. Please try again."
  }
}

