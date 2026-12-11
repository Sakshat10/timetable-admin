import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { INVITATION_STATUSES, type RegistrationInvitation } from "../src/lib/api/schools.ts"
import { cannotGenerateReason, invitationStatusLabel, invitationSummary, registrationShareText } from "../src/lib/schools/invitation.ts"
import { adminDisplayName } from "../src/lib/schools/labels.ts"
import { uuid } from "./helpers/schools-backend.ts"

// The pure helpers behind the registration-code screens: what the owner copies for the school, how each invitation status is worded, and when "Generate" is offered.

const invitation = (patch: Partial<RegistrationInvitation> = {}): RegistrationInvitation => ({
  schoolId: uuid(1),
  status: "PENDING",
  createdAt: "2026-12-06T10:00:00.000Z",
  expiresAt: "2026-12-07T10:00:00.000Z",
  consumedAt: null,
  revokedAt: null,
  adminCount: 0,
  canGenerate: false,
  ...patch,
})

describe("the details the owner shares with the school", () => {
  const text = registrationShareText({ schoolName: "Greenfield High", schoolId: uuid(1), registrationCode: "stk_EXAMPLE", expiresAt: "2026-12-07T10:00:00.000Z" })

  it("carries the School ID, the code and how to register, and nothing else secret", () => {
    assert.match(text, /School: Greenfield High/)
    assert.match(text, new RegExp(`School ID: ${uuid(1)}`))
    assert.match(text, /Registration code: stk_EXAMPLE/)
    assert.match(text, /works once and expires/)
    assert.match(text, /choose Sign up, and enter the School ID, this registration code, your email address and a password you choose/)
    assert.ok(!/temporary password/i.test(text), "there is no temporary password any more")
  })
})

describe("invitation status", () => {
  it("has a short label for every status the backend returns", () => {
    assert.deepEqual(INVITATION_STATUSES.map(invitationStatusLabel), ["No code issued", "Pending", "Used", "Revoked", "Expired"])
  })

  it("explains each status and the next step", () => {
    assert.match(invitationSummary(invitation()), /waiting to be used.*Revoke it/)
    assert.match(invitationSummary(invitation({ status: "CONSUMED", consumedAt: "2026-12-06T11:00:00.000Z", adminCount: 1 })), /registered with the code/)
    assert.match(invitationSummary(invitation({ status: "REVOKED", revokedAt: "2026-12-06T11:00:00.000Z", canGenerate: true })), /revoked.*Generate a new one/)
    assert.match(invitationSummary(invitation({ status: "EXPIRED", canGenerate: true })), /expired.*Generate a new one/)
    assert.match(invitationSummary(invitation({ status: "NONE", createdAt: null, expiresAt: null, canGenerate: true })), /No registration code has been issued.*Generate one/)
    assert.ok(!/Generate/.test(invitationSummary(invitation({ status: "EXPIRED", canGenerate: false, adminCount: 1 }))), "no generate hint when the backend would refuse")
  })

  it("says why a code cannot be generated: a pending code (revoke first) or an existing administrator", () => {
    assert.equal(cannotGenerateReason(invitation({ canGenerate: true, status: "REVOKED" })), null)
    assert.match(cannotGenerateReason(invitation())!, /Revoke it first/)
    assert.match(cannotGenerateReason(invitation({ status: "CONSUMED", adminCount: 1 }))!, /already has an administrator/)
  })
})

describe("administrator names", () => {
  it("an administrator who registered without a name is shown by email; a named one by name", () => {
    assert.equal(adminDisplayName({ name: null, email: "head@school.example" }), "head@school.example")
    assert.equal(adminDisplayName({ name: "  ", email: "head@school.example" }), "head@school.example")
    assert.equal(adminDisplayName({ name: "Asha Rao", email: "asha@school.example" }), "Asha Rao")
  })
})
