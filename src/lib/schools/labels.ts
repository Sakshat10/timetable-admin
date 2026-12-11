// Display text for backend values. Pure data, no framework imports, so it is unit-tested. A value this file does not know is shown humanised (never hidden,
// never mapped to something friendlier than the backend said), so a backend that adds a code does not break a page.

const humanise = (value: string): string => {
  const text = value.replace(/[_-]+/g, " ").trim().toLowerCase()
  return text === "" ? "Unknown" : text.charAt(0).toUpperCase() + text.slice(1)
}

const SCHOOL_TYPE_LABELS: Readonly<Record<string, string>> = { PRIMARY: "Primary", SECONDARY: "Secondary", CUSTOM: "Other" }
export const schoolTypeLabel = (type: string): string => SCHOOL_TYPE_LABELS[type] ?? humanise(type)

export const schoolStatusLabel = (status: string): string => (status === "ACTIVE" ? "Active" : status === "SUSPENDED" ? "Suspended" : humanise(status))

/** Short label for the "why is access refused" badge, keyed by the backend's access code. */
const ACCESS_CODE_LABELS: Readonly<Record<string, string>> = {
  SCHOOL_NOT_FOUND: "School record unavailable",
  SCHOOL_SUSPENDED: "School suspended",
  SUBSCRIPTION_EXPIRED: "Subscription expired",
  SUBSCRIPTION_NOT_STARTED: "Subscription not started",
  SUBSCRIPTION_CANCELLED: "Subscription cancelled",
  SUBSCRIPTION_SUSPENDED: "Subscription suspended",
}
export const accessCodeLabel = (code: string | null): string => (code === null ? "Access refused" : (ACCESS_CODE_LABELS[code] ?? humanise(code)))

/** One-sentence explanation of a refusal, for the details page and the reactivation notice. */
const ACCESS_CODE_EXPLANATIONS: Readonly<Record<string, string>> = {
  SCHOOL_NOT_FOUND: "The platform could not find an active record for this school.",
  SCHOOL_SUSPENDED: "The school account is suspended, so its administrators cannot sign in and open sessions are refused.",
  SUBSCRIPTION_EXPIRED: "The subscription has ended, so the school is refused until it is renewed.",
  SUBSCRIPTION_NOT_STARTED: "The subscription starts in the future, so the school is refused until then.",
  SUBSCRIPTION_CANCELLED: "The subscription was cancelled, so the school is refused.",
  SUBSCRIPTION_SUSPENDED: "The subscription is suspended, so the school is refused.",
}
export const accessCodeExplanation = (code: string | null): string => (code === null ? "The platform refuses this school." : (ACCESS_CODE_EXPLANATIONS[code] ?? `The platform refuses this school (${code}).`))

const AUDIT_ACTION_LABELS: Readonly<Record<string, string>> = {
  SCHOOL_CREATED: "School created",
  SCHOOL_ADMIN_CREATED: "Administrator created",
  TEMP_CREDENTIALS_ISSUED: "Temporary credentials issued",
  SUBSCRIPTION_INITIALIZED: "Subscription created",
  ADMIN_PASSWORD_CHANGED: "Administrator changed their password",
  SCHOOL_SUSPENDED: "School suspended",
  SCHOOL_REACTIVATED: "School reactivated",
  SUBSCRIPTION_UPDATED: "Subscription updated",
  SUBSCRIPTION_EXTENDED: "Subscription extended",
  ADMIN_DEACTIVATED: "Administrator deactivated",
  ADMIN_REACTIVATED: "Administrator reactivated",
  ADMIN_PASSWORD_RESET: "Administrator password reset",
  OWNER_LOGIN_SUCCEEDED: "Owner signed in",
  OWNER_LOGIN_FAILED: "Owner sign-in failed",
  OWNER_LOGOUT: "Owner signed out",
  OWNER_CREATED: "Owner account created",
  OWNER_PASSWORD_CHANGED: "Owner changed their password",
  OWNER_PASSWORD_RECOVERED: "Owner password recovered",
  OWNER_DEACTIVATED: "Owner account deactivated",
  OWNER_REACTIVATED: "Owner account reactivated",
  OWNER_SESSIONS_REVOKED: "Owner sessions revoked",
  REGISTRATION_INVITATION_CREATED: "Registration code issued",
  REGISTRATION_INVITATION_REVOKED: "Registration code revoked",
  REGISTRATION_INVITATION_REGENERATED: "New registration code issued",
  SCHOOL_ADMIN_REGISTERED: "Administrator registered with a code",
  SCHOOL_ADMIN_REGISTRATION_FAILED: "Administrator registration refused",
}
/** How an administrator is named on screen: their name, or their email when they registered without one (backend `name: null`). */
export const adminDisplayName = (admin: { name: string | null; email: string }): string => (admin.name && admin.name.trim() !== "" ? admin.name : admin.email)

export const auditActionLabel = (action: string): string => AUDIT_ACTION_LABELS[action] ?? humanise(action)

const AUDIT_ACTOR_LABELS: Readonly<Record<string, string>> = { PLATFORM_OWNER: "Platform owner", SCHOOL_ADMIN: "School administrator", SYSTEM: "System" }
export const auditActorLabel = (actorType: string): string => AUDIT_ACTOR_LABELS[actorType] ?? humanise(actorType)

const AUDIT_TARGET_LABELS: Readonly<Record<string, string>> = { SCHOOL: "School", ADMIN: "Administrator", SUBSCRIPTION: "Subscription", OWNER: "Platform owner", OWNER_LOGIN: "Attempted owner sign-in" }
export const auditTargetLabel = (targetType: string): string => AUDIT_TARGET_LABELS[targetType] ?? humanise(targetType)

export interface ApiErrorLike {
  kind: string
  message: string
  retryAfterSeconds?: number | undefined
}

export interface ErrorDescription {
  title: string
  detail: string
  /** Trying again can help (a network or server problem), as opposed to a refusal that will repeat. */
  retryable: boolean
}

const isErrorLike = (error: unknown): error is ApiErrorLike =>
  typeof error === "object" && error !== null && typeof (error as ApiErrorLike).kind === "string" && typeof (error as ApiErrorLike).message === "string"

/**
 * What to tell the owner about a failed request. The backend's own message is shown for the refusals it explains (400, 403, 404, 409): that is the accurate text.
 * It is never shown for 5xx or unexpected replies (those can come from a platform in front of the backend), and the temporary password can never be in it:
 * the backend never echoes request bodies.
 */
export function describeApiError(error: unknown, what: string): ErrorDescription {
  if (!isErrorLike(error)) return { title: `Could not ${what}`, detail: "Something went wrong. Please try again.", retryable: true }
  switch (error.kind) {
    case "network":
      return { title: `Could not ${what}`, detail: "The server could not be reached. Check your connection and try again.", retryable: true }
    case "server":
      return { title: `Could not ${what}`, detail: "The platform service is unavailable right now. Nothing was changed. Try again shortly.", retryable: true }
    case "rate-limited": {
      const seconds = error.retryAfterSeconds
      const wait = seconds === undefined ? "a moment" : seconds < 90 ? `${Math.max(1, seconds)} seconds` : `${Math.ceil(seconds / 60)} minutes`
      return { title: "Too many requests", detail: `Please wait ${wait} and try again.`, retryable: true }
    }
    case "unauthorized":
      return { title: "Your session has ended", detail: "Sign in again to continue.", retryable: false }
    case "forbidden":
    case "validation":
    case "not-found":
    case "conflict":
      return { title: `Could not ${what}`, detail: error.message, retryable: false }
    default:
      return { title: `Could not ${what}`, detail: "The server sent a reply this console does not understand. Nothing was changed.", retryable: true }
  }
}

export type AdminPasswordState = "must-change" | "changed" | "none"

/** Where an administrator is with their password, from the two backend fields (`mustChangePassword`, `passwordChangedAt`). */
export function adminPasswordState(admin: { mustChangePassword: boolean; passwordChangedAt: string | null }): AdminPasswordState {
  if (admin.mustChangePassword) return "must-change"
  return admin.passwordChangedAt !== null ? "changed" : "none"
}
