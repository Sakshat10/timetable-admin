// The wording of toasts and notices for owner actions, as pure functions so the exact text is unit-tested (a regression in what the owner is told about a refused or
// no-op change is a regression in accuracy). Every sentence says only what the backend's reply supports.

export interface Notice {
  title: string
  description: string
}

export const errorCodeOf = (error: unknown): string | undefined => {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === "string" ? code : undefined
}

/** The backend answers 409 with code NO_CHANGE when a request would change nothing (someone else already made the change, or the values are identical). */
export const isNoChange = (error: unknown): boolean => errorCodeOf(error) === "NO_CHANGE"

const REFRESHED = "Nothing was changed. The page has been refreshed with the current state."

/** Phase 4B: suspend or reactivate hit a 409 NO_CHANGE (someone else already made the change). */
export function schoolNoChangeNotice(action: "suspend" | "reactivate", schoolName: string): Notice {
  return { title: action === "suspend" ? `${schoolName} was already suspended` : `${schoolName} is already active`, description: REFRESHED }
}

export function adminNoChangeNotice(action: "deactivate" | "reactivate", adminName: string): Notice {
  return { title: action === "deactivate" ? `${adminName} was already deactivated` : `${adminName} is already active`, description: REFRESHED }
}

export function subscriptionNoChangeNotice(): Notice {
  return { title: "The subscription already has these values", description: REFRESHED }
}

/** POST .../subscription on a school that already has one (409 SUBSCRIPTION_EXISTS). */
export function subscriptionExistsNotice(): Notice {
  return { title: "This school already has a subscription", description: "It was created in the meantime. The page has been refreshed: use Update subscription to change it." }
}

/** PATCH or extend on a school with no subscription (404 SUBSCRIPTION_NOT_FOUND). */
export function subscriptionMissingNotice(): Notice {
  return { title: "This school has no subscription", description: "The page has been refreshed. Create a subscription first." }
}

/** Shown before deactivating the only ACTIVE administrator of a school. The backend does not prevent this, and a password reset never makes an inactive administrator active: the only way back in is to reactivate one. */
export function onlyActiveAdminWarning(schoolName: string): string {
  return `This is the only active administrator of ${schoolName}. Nobody at the school will be able to sign in until you reactivate an administrator.`
}

/** "3 devices were signed out", "1 device was signed out", "No open sessions were signed out". The count is the backend's `devicesSignedOut`. */
export function devicesSignedOutText(count: number): string {
  if (count === 0) return "No open sessions were signed out"
  return count === 1 ? "1 device was signed out" : `${count} devices were signed out`
}

/** What the owner is told after deactivating an administrator. */
export function adminDeactivatedNotice(adminName: string, devicesSignedOut: number): Notice {
  return { title: `${adminName} was deactivated`, description: `${devicesSignedOutText(devicesSignedOut)}. They cannot sign in until you reactivate them.` }
}

/** After reactivating: the account is active again, but the SCHOOL may still refuse it (`schoolAccess`), and the administrator must sign in afresh. */
export function adminReactivatedNotice(adminName: string, schoolAccessAllowed: boolean, refusalExplanation: string): { notice: Notice; stillRefused: boolean } {
  if (!schoolAccessAllowed) {
    return { notice: { title: `${adminName} was reactivated, but the school is still refused`, description: refusalExplanation }, stillRefused: true }
  }
  return { notice: { title: `${adminName} was reactivated`, description: "They need to sign in again." }, stillRefused: false }
}

/** The line shown with a freshly issued password: the sessions that were ended, and that the old password no longer works. Never includes the password. */
export function passwordResetSummary(devicesSignedOut: number, isActive: boolean): string {
  const base = `${devicesSignedOutText(devicesSignedOut)}, and the previous password no longer works.`
  return isActive ? base : `${base} This administrator is deactivated, so they cannot sign in until you reactivate them.`
}

/** What a subscription call tells the owner about the combined effect: the backend's `access` verdict, shown, never recomputed. */
export function subscriptionAccessNotice(allowed: boolean, refusalExplanation: string): string | null {
  return allowed ? null : `The school is still refused: ${refusalExplanation}`
}
