import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import {
  adminDeactivatedNotice,
  adminNoChangeNotice,
  adminReactivatedNotice,
  devicesSignedOutText,
  errorCodeOf,
  isNoChange,
  onlyActiveAdminWarning,
  passwordResetSummary,
  schoolNoChangeNotice,
  subscriptionAccessNotice,
  subscriptionExistsNotice,
  subscriptionMissingNotice,
  subscriptionNoChangeNotice,
} from "../src/lib/schools/notices.ts"
import { ApiError } from "../src/lib/api/client.ts"

const conflict = (code: string) => new ApiError({ message: "x", status: 409, kind: "conflict", code })

describe("Phase 4B regression: reactivate / suspend 409 NO_CHANGE wording", () => {
  it("reactivating a school that is already active says 'is already active', never 'already suspended'", () => {
    const notice = schoolNoChangeNotice("reactivate", "Riverside High")
    assert.equal(notice.title, "Riverside High is already active")
    assert.equal(notice.description, "Nothing was changed. The page has been refreshed with the current state.")
    assert.ok(!/suspended/i.test(notice.title))
  })

  it("suspending a school that is already suspended says 'was already suspended'", () => {
    assert.equal(schoolNoChangeNotice("suspend", "Riverside High").title, "Riverside High was already suspended")
  })

  it("the confirm dialog uses the shared wording and the shared NO_CHANGE test, not hand-written strings", () => {
    const source = readFileSync(new URL("../src/components/schools/school-status-confirm.tsx", import.meta.url), "utf8")
    assert.match(source, /schoolNoChangeNotice\(/)
    assert.match(source, /isNoChange\(/)
    assert.ok(!/already suspended|is already active/.test(source), "no duplicate hard-coded wording")
  })
})

describe("NO_CHANGE detection", () => {
  it("is true only for a conflict whose code is NO_CHANGE", () => {
    assert.equal(isNoChange(conflict("NO_CHANGE")), true)
    assert.equal(isNoChange(conflict("SUBSCRIPTION_EXISTS")), false)
    assert.equal(isNoChange(new Error("NO_CHANGE")), false)
    assert.equal(isNoChange(null), false)
    assert.equal(errorCodeOf({ code: 5 }), undefined)
  })
})

describe("administrator wording", () => {
  it("no-change", () => {
    assert.equal(adminNoChangeNotice("deactivate", "Asha").title, "Asha was already deactivated")
    assert.equal(adminNoChangeNotice("reactivate", "Asha").title, "Asha is already active")
  })
  it("devicesSignedOut: 0, 1 and many are each stated exactly", () => {
    assert.equal(devicesSignedOutText(0), "No open sessions were signed out")
    assert.equal(devicesSignedOutText(1), "1 device was signed out")
    assert.equal(devicesSignedOutText(4), "4 devices were signed out")
  })
  it("deactivation reports the count and that they cannot sign in", () => {
    const notice = adminDeactivatedNotice("Asha", 3)
    assert.equal(notice.title, "Asha was deactivated")
    assert.match(notice.description, /3 devices were signed out/)
    assert.match(notice.description, /cannot sign in until you reactivate/)
  })
  it("reactivation says the school may still refuse them, using the backend's explanation", () => {
    const refused = adminReactivatedNotice("Asha", false, "The school is suspended.")
    assert.equal(refused.stillRefused, true)
    assert.match(refused.notice.title, /still refused/)
    assert.equal(refused.notice.description, "The school is suspended.")
    const fine = adminReactivatedNotice("Asha", true, "")
    assert.equal(fine.stillRefused, false)
    assert.match(fine.notice.description, /sign in again/)
  })
  it("password reset summary never implies sessions are kept and never contains a password", () => {
    const text = passwordResetSummary(2, true)
    assert.match(text, /2 devices were signed out/)
    assert.match(text, /previous password no longer works/)
    assert.ok(!/preserved|kept|remain signed/i.test(text))
    assert.match(passwordResetSummary(0, false), /deactivated/)
  })
})

describe("subscription wording", () => {
  it("no-change, exists, missing", () => {
    assert.equal(subscriptionNoChangeNotice().title, "The subscription already has these values")
    assert.match(subscriptionExistsNotice().description, /Update subscription/)
    assert.match(subscriptionMissingNotice().description, /Create a subscription first/)
  })
  it("the access notice appears only when the school is still refused", () => {
    assert.equal(subscriptionAccessNotice(true, "x"), null)
    assert.equal(subscriptionAccessNotice(false, "Its subscription has expired."), "The school is still refused: Its subscription has expired.")
  })
})

describe("Phase 4C verification: the only-active-administrator warning", () => {
  it("names the school and says the way back in is to REACTIVATE an administrator", () => {
    const text = onlyActiveAdminWarning("Riverside High")
    assert.match(text, /only active administrator of Riverside High/)
    assert.match(text, /reactivate an administrator/)
  })
  it("never offers a password reset as the way back in (a reset does not make an inactive administrator active)", () => {
    assert.ok(!/reset/i.test(onlyActiveAdminWarning("Riverside High")))
  })
  it("never claims the platform blocks the deactivation (the backend has no last-administrator rule)", () => {
    assert.ok(!/cannot|can't|not allowed|prevent|blocked/i.test(onlyActiveAdminWarning("Riverside High")))
  })
})
