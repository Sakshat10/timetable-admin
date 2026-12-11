// Pure helpers for a school's one-time registration code (no React, unit-tested). The code itself is passed in by the caller from component state; nothing here keeps it.

import type { InvitationStatus, RegistrationInvitation } from "../api/schools.ts"
import { formatDateTime } from "../utils/format.ts"

/** What the owner sends to the school, securely: the School ID, the code and how to use it. Never a password (there is none: the administrator chooses it). */
export function registrationShareText(details: { schoolName: string; schoolId: string; registrationCode: string; expiresAt: string }): string {
  return [
    `School: ${details.schoolName}`,
    `School ID: ${details.schoolId}`,
    `Registration code: ${details.registrationCode}`,
    `The code works once and expires ${formatDateTime(details.expiresAt)}.`,
    "",
    "To register the school's administrator: open the school app, choose Sign up, and enter the School ID, this registration code, your email address and a password you choose. Then sign in with the School ID, your email and that password.",
  ].join("\n")
}

const STATUS_LABELS: Readonly<Record<InvitationStatus, string>> = {
  NONE: "No code issued",
  PENDING: "Pending",
  CONSUMED: "Used",
  REVOKED: "Revoked",
  EXPIRED: "Expired",
}
export const invitationStatusLabel = (status: InvitationStatus): string => STATUS_LABELS[status]

/** One sentence that says where the invitation stands and what the owner can do next. */
export function invitationSummary(invitation: RegistrationInvitation): string {
  const when = (iso: string | null) => (iso ? formatDateTime(iso) : "an unknown time")
  switch (invitation.status) {
    case "PENDING":
      return `A registration code is waiting to be used. It expires ${when(invitation.expiresAt)}. Revoke it if it was shared with the wrong person, then generate a new one.`
    case "CONSUMED":
      return `The school's administrator registered with the code on ${when(invitation.consumedAt)}.`
    case "REVOKED":
      return invitation.canGenerate ? `The code was revoked on ${when(invitation.revokedAt)}. Generate a new one to invite the administrator.` : `The code was revoked on ${when(invitation.revokedAt)}.`
    case "EXPIRED":
      return invitation.canGenerate ? `The code expired on ${when(invitation.expiresAt)} without being used. Generate a new one.` : `The code expired on ${when(invitation.expiresAt)}.`
    case "NONE":
      return invitation.canGenerate ? "No registration code has been issued for this school. Generate one to invite its administrator." : "No registration code has been issued for this school."
  }
}

/** Why a new code cannot be generated now, or null when it can. */
export function cannotGenerateReason(invitation: RegistrationInvitation): string | null {
  if (invitation.canGenerate) return null
  if (invitation.status === "PENDING") return "A code is already pending. Revoke it first: a school never has two usable codes."
  if (invitation.adminCount > 0) return "This school already has an administrator. A registration code only registers the first one; that administrator adds others."
  return "A new code cannot be generated right now."
}
