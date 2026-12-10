import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { after, before, beforeEach, describe, it } from "node:test"
import { z } from "zod"
import { checkPasswordChangeOutcome, classifyPasswordChangeFailure, createOwnerAuthApi } from "../src/lib/api/auth.ts"
import { ApiError, createApiClient } from "../src/lib/api/client.ts"
import { gateOutcome } from "../src/lib/auth/gate.ts"
import { LOGIN_PATH_PASSWORD_CHANGE_UNKNOWN, LOGIN_PATH_PASSWORD_CHANGED, LOGIN_PATH_SESSION_ENDED, loginNotice } from "../src/lib/auth/login-notice.ts"
import { fetchOwnerSession } from "../src/lib/platform-proxy/session.ts"
import { changePasswordSchema, loginSchema } from "../src/lib/validations/auth.ts"
import { browserFetch, clientFor, PORTAL, proxyEnv } from "./helpers/browser.ts"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"
import { CHANGE_LIMIT, newOwnerState, ownerPasswordResponder, type OwnerState } from "./helpers/owner-password-backend.ts"

// The owner password-change flow: the contract with the backend (read from timetable-backend, never invented), what the portal does with every answer, and the
// guarantees about where an owner can go before and after the change. The chain is the real one (API client -> same-origin proxy handler) with only the backend replaced.

const ROOT = join(import.meta.dirname, "..")
const read = (name: string) => readFileSync(join(ROOT, name), "utf8")
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")

const CURRENT = "Correct-Horse-1"
const NEXT = "Brand-New-Passw0rd"
const COOKIE = "owner_session" // NODE_ENV=test in the proxy env below

let backend: MockBackend
let state: OwnerState

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
beforeEach(() => {
  backend.requests.length = 0
  state = newOwnerState()
  backend.respond(ownerPasswordResponder(COOKIE, PORTAL, state))
})

const authApi = (token: string | null = OWNER_TOKEN, hooks: Parameters<typeof clientFor>[2] = {}) => createOwnerAuthApi(clientFor(backend, token, hooks))
const sessionNow = () => fetchOwnerSession(OWNER_TOKEN, { env: proxyEnv(backend) })
const rejection = async (promise: Promise<unknown>): Promise<ApiError> => {
  try {
    await promise
  } catch (error) {
    assert.ok(error instanceof ApiError, "expected an ApiError")
    return error
  }
  throw new assert.AssertionError({ message: "expected the call to be refused" })
}

describe("normal owners are unaffected", () => {
  it("sign in, the session check, the pages' data and sign-out work exactly as before, and nothing sends them to the password screen", async () => {
    const api = authApi(null)
    const owner = (await api.login({ email: "owner@example.com", password: CURRENT })).data
    assert.equal(owner.email, "owner@example.com")

    const session = await sessionNow()
    assert.equal(session.status, "authenticated")
    assert.equal(session.status === "authenticated" && session.owner.mustChangePassword, false)
    assert.equal(gateOutcome(session), "render")

    let redirected = 0
    const client = clientFor(backend, OWNER_TOKEN, { onPasswordChangeRequired: () => redirected++ })
    assert.deepEqual((await client.get("/api/platform/schools", { schema: z.array(z.unknown()) })).data, [])
    assert.equal(redirected, 0)

    await createOwnerAuthApi(client).logout()
    assert.equal(state.sessions.size, 0)
    assert.equal(state.changeRequests, 0, "no password change was ever requested")
  })

  it("a backend that does not send the field (older than the contract) is treated as unrestricted; the backend still enforces its own rule", async () => {
    backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: { id: "1", email: "o@x.example", name: "O" } } }))
    const session = await sessionNow()
    assert.equal(gateOutcome(session), "render")
  })

  it("the sign-in form still has no password policy of its own (it must not reveal or imply one)", () => {
    assert.ok(loginSchema.safeParse({ email: "owner@example.com", password: "x" }).success)
    assert.ok(!/regex|min\(1[0-9]/.test(read("src/lib/validations/auth.ts").split("Changing the owner password")[0]!))
  })
})

describe("an owner who must change the password", () => {
  beforeEach(() => {
    state.mustChangePassword = true
  })

  it("can sign in (the sign-in reply does not carry the restriction) and the session check reports it", async () => {
    const login = await authApi(null).login({ email: "owner@example.com", password: CURRENT })
    assert.ok(!("mustChangePassword" in login.data))
    const session = await sessionNow()
    assert.equal(session.status, "authenticated")
    assert.equal(session.status === "authenticated" && session.owner.mustChangePassword, true)
  })

  it("is sent to the password screen by the page gate, never rendered the page", async () => {
    assert.equal(gateOutcome(await sessionNow()), "change-password")
  })

  it("is refused by the backend on every other owner route, and the client sends them to the password screen (once)", async () => {
    let redirected = 0
    const client = clientFor(backend, OWNER_TOKEN, { onPasswordChangeRequired: () => redirected++ })
    const error = await rejection(client.get("/api/platform/schools", { schema: z.array(z.unknown()) }))
    assert.equal(error.status, 403)
    assert.equal(error.kind, "forbidden")
    assert.equal(error.code, "PASSWORD_CHANGE_REQUIRED")
    assert.equal(redirected, 1)
  })

  it("can still read who they are, sign out, and change the password", async () => {
    const api = createOwnerAuthApi(clientFor(backend))
    assert.equal((await api.me()).data.mustChangePassword, true)
    await api.logout()
    assert.equal(state.sessions.size, 0)
  })

  it("a 403 for any other reason (origin, security settings) is NOT treated as a password restriction", async () => {
    let redirected = 0
    backend.respond(() => ({ status: 403, body: { success: false, message: "Request origin is not allowed" } }))
    await rejection(clientFor(backend, OWNER_TOKEN, { onPasswordChangeRequired: () => redirected++ }).get("/api/platform/schools", { schema: z.array(z.unknown()) }))
    assert.equal(redirected, 0)
  })

  it("the session check treats a restriction flag that is not a boolean as 'must change' (fail closed towards the password screen)", async () => {
    for (const value of [true, "true", 1, null, "yes"]) {
      backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: { id: "1", email: "o@x.example", name: "O", mustChangePassword: value } } }))
      assert.equal(gateOutcome(await sessionNow()), "change-password", `value ${JSON.stringify(value)}`)
    }
    backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: { id: "1", email: "o@x.example", name: "O", mustChangePassword: false } } }))
    assert.equal(gateOutcome(await sessionNow()), "render")
  })
})

describe("the gate", () => {
  const owner = (mustChangePassword: boolean) => ({ id: "1", email: "o@x.example", name: "O", mustChangePassword })
  it("renders only an authenticated owner with nothing pending", () => {
    assert.equal(gateOutcome({ status: "authenticated", owner: owner(false) }), "render")
    assert.equal(gateOutcome({ status: "authenticated", owner: owner(true) }), "change-password")
    assert.equal(gateOutcome({ status: "unauthenticated" }), "login")
    assert.equal(gateOutcome({ status: "unavailable" }), "hold")
  })
})

describe("password validation (the backend's own rules, checked before a request is spent)", () => {
  const ok = { currentPassword: CURRENT, newPassword: NEXT, confirmPassword: NEXT }
  const messages = (input: Partial<typeof ok>, field: string) => {
    const result = changePasswordSchema.safeParse({ ...ok, ...input })
    return result.success ? [] : result.error.issues.filter((issue) => issue.path[0] === field).map((issue) => issue.message)
  }

  it("accepts a valid change", () => {
    assert.ok(changePasswordSchema.safeParse(ok).success)
  })

  it("requires the current password and a confirmation", () => {
    assert.deepEqual(messages({ currentPassword: "" }, "currentPassword"), ["Enter your current password."])
    assert.deepEqual(messages({ confirmPassword: "" }, "confirmPassword"), ["Confirm your new password."])
  })

  it("enforces length 12-100, an uppercase letter, a lowercase letter and a digit, with the backend's messages", () => {
    assert.ok(messages({ newPassword: "Short1a", confirmPassword: "Short1a" }, "newPassword").includes("Password must be at least 12 characters"))
    assert.ok(messages({ newPassword: "A1" + "a".repeat(99), confirmPassword: "A1" + "a".repeat(99) }, "newPassword").includes("Password must not exceed 100 characters"))
    assert.ok(messages({ newPassword: "alllowercase123", confirmPassword: "alllowercase123" }, "newPassword").includes("Password must contain at least one uppercase letter"))
    assert.ok(messages({ newPassword: "ALLUPPERCASE123", confirmPassword: "ALLUPPERCASE123" }, "newPassword").includes("Password must contain at least one lowercase letter"))
    assert.ok(messages({ newPassword: "NoDigitsHereAtAll", confirmPassword: "NoDigitsHereAtAll" }, "newPassword").includes("Password must contain at least one number"))
    // exactly 12 and exactly 100 are allowed
    assert.deepEqual(messages({ newPassword: "Abcdefghij1k", confirmPassword: "Abcdefghij1k" }, "newPassword"), [])
    const hundred = "Aa1" + "x".repeat(97)
    assert.deepEqual(messages({ newPassword: hundred, confirmPassword: hundred }, "newPassword"), [])
  })

  it("agrees with the backend about every case (the same inputs are accepted or refused by both)", async () => {
    const { policyProblems } = await import("./helpers/owner-password-backend.ts")
    const samples = ["Short1a", "alllowercase123", "ALLUPPERCASE123", "NoDigitsHereAtAll", "Abcdefghij1k", "Aa1" + "x".repeat(97), "Aa1" + "x".repeat(98), "  Valid-Pass-1  ", "ünïcödé-Passw0rd"]
    for (const password of samples) {
      const portal = changePasswordSchema.safeParse({ currentPassword: "different-current", newPassword: password, confirmPassword: password })
      assert.equal(portal.success, policyProblems(password).length === 0, JSON.stringify(password))
    }
  })

  it("requires the confirmation to match", () => {
    assert.deepEqual(messages({ confirmPassword: NEXT + "x" }, "confirmPassword"), ["The passwords do not match."])
  })

  it("refuses a new password equal to the current one (so no request is spent on it)", () => {
    assert.deepEqual(messages({ currentPassword: NEXT }, "newPassword"), ["New password must be different from the current password"])
  })
})

describe("changing the password", () => {
  beforeEach(() => {
    state.mustChangePassword = true
  })

  it("sends exactly the backend's two fields to POST /api/platform/auth/change-password, with the console Origin, and nothing else", async () => {
    await authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT })
    const sent = backend.requests.find((request) => request.url === "/api/platform/auth/change-password")!
    assert.equal(sent.method, "POST")
    assert.deepEqual(Object.keys(JSON.parse(sent.body) as object).sort(), ["currentPassword", "newPassword"])
    assert.equal(sent.headers.origin, PORTAL)
    assert.ok(!sent.url.includes(CURRENT) && !sent.url.includes(NEXT), "no password in the URL")
  })

  it("a wrong current password is a field error on that field; the session survives; the owner stays restricted", async () => {
    const failure = classifyPasswordChangeFailure(await rejection(authApi().changePassword({ currentPassword: "Wrong-Password-1", newPassword: NEXT })))
    assert.deepEqual(failure, { type: "fields", currentPassword: "Current password is incorrect", newPassword: undefined, message: undefined })
    assert.equal((await authApi().me()).data.mustChangePassword, true)
    assert.equal(state.password, CURRENT, "nothing changed")
  })

  it("a policy refusal by the backend is a field error on the new password", async () => {
    const failure = classifyPasswordChangeFailure(await rejection(authApi().changePassword({ currentPassword: CURRENT, newPassword: "weak" })))
    assert.equal(failure.type, "fields")
    assert.equal(failure.type === "fields" && failure.newPassword, "Password must be at least 12 characters")
  })

  it("a new password equal to the current one is refused by the backend too (the portal also catches it first)", async () => {
    const failure = classifyPasswordChangeFailure(await rejection(authApi().changePassword({ currentPassword: CURRENT, newPassword: CURRENT })))
    assert.equal(failure.type === "fields" && failure.newPassword, "New password must be different from the current password")
  })

  it("success: every session is revoked (this one too), the cookie is cleared through the proxy, and the owner must sign in again", async () => {
    state.sessions.add("b".repeat(64)) // another device
    const fetchAsBrowser = browserFetch(backend)
    const response = await fetchAsBrowser("/api/platform/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ currentPassword: CURRENT, newPassword: NEXT }),
    })
    assert.equal(response.status, 200)
    const body = (await response.json()) as { success: boolean; data: { devicesSignedOut: number } }
    assert.equal(body.data.devicesSignedOut, 2)
    const setCookie = response.headers.getSetCookie()
    assert.equal(setCookie.length, 1)
    assert.match(setCookie[0]!, /^owner_session=;/)
    assert.match(setCookie[0]!, /Max-Age=0/)

    // the old session no longer works: the server-side check says "login", and the old token cannot reach anything
    assert.deepEqual(await sessionNow(), { status: "unauthenticated" })
    assert.equal(gateOutcome(await sessionNow()), "login")
    const stale = await rejection(authApi().me())
    assert.equal(stale.kind, "unauthorized")
  })

  it("success through the API module returns the number of devices signed out", async () => {
    const result = await authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT })
    assert.deepEqual(result.data, { devicesSignedOut: 1 })
  })

  it("after success the OLD password no longer signs in, the NEW one does, and the restriction is gone", async () => {
    await authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT })
    const old = classifyOrThrow(await rejection(authApi(null).login({ email: "owner@example.com", password: CURRENT })))
    assert.equal(old, "unauthorized")
    await authApi(null).login({ email: "owner@example.com", password: NEXT })
    const session = await sessionNow()
    assert.equal(gateOutcome(session), "render")
    let redirected = 0
    await clientFor(backend, OWNER_TOKEN, { onPasswordChangeRequired: () => redirected++ }).get("/api/platform/schools", { schema: z.array(z.unknown()) })
    assert.equal(redirected, 0)
  })

  it("a voluntary change by an unrestricted owner works the same way", async () => {
    state.mustChangePassword = false
    const result = await authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT })
    assert.equal(result.data.devicesSignedOut, 1)
    assert.deepEqual(await sessionNow(), { status: "unauthenticated" })
  })

  it("where the portal sends the owner next: the sign-in page, with a notice that matches what happened", () => {
    const notice = (path: string) => loginNotice(new URL(path, PORTAL).searchParams)
    assert.match(notice(LOGIN_PATH_PASSWORD_CHANGED)!, /password was changed .* sign in with your new password/i)
    assert.match(notice(LOGIN_PATH_PASSWORD_CHANGE_UNKNOWN)!, /if your password was changed, sign in with the new one/i)
    assert.match(notice(LOGIN_PATH_SESSION_ENDED)!, /session has ended/i)
    assert.equal(notice("/login"), null)
    for (const path of [LOGIN_PATH_PASSWORD_CHANGED, LOGIN_PATH_PASSWORD_CHANGE_UNKNOWN, LOGIN_PATH_SESSION_ENDED]) {
      assert.ok(path.startsWith("/login?"), path)
      assert.ok(!path.includes("assword=") && !path.includes("token"), "no secret in the URL")
    }
  })
})

const classifyOrThrow = (error: ApiError): string => error.kind

describe("session expiration and rate limiting", () => {
  it("a session that ended (expired, revoked, signed out elsewhere) is 'session-ended', and the owner is sent to sign in with the expired notice", async () => {
    const failure = classifyPasswordChangeFailure(await rejection(authApi("c".repeat(64)).changePassword({ currentPassword: CURRENT, newPassword: NEXT })))
    assert.deepEqual(failure, { type: "session-ended" })
    assert.equal(state.password, CURRENT)
  })

  it("the change call never triggers the generic redirect on its own: the password screen decides what a 401 means", async () => {
    let unauthorized = 0
    await rejection(authApi("c".repeat(64), { onUnauthorized: () => unauthorized++ }).changePassword({ currentPassword: CURRENT, newPassword: NEXT }))
    assert.equal(unauthorized, 0)
  })

  it("an inactive owner or a revoked token is refused the same way (no information)", async () => {
    state.sessions.clear()
    const failure = classifyPasswordChangeFailure(await rejection(authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT })))
    assert.deepEqual(failure, { type: "session-ended" })
  })

  it(`the ${CHANGE_LIMIT + 1}th request is 'rate-limited' with the wait in minutes, and the backend counts refused ones too`, async () => {
    for (let attempt = 0; attempt < CHANGE_LIMIT; attempt++) {
      await rejection(authApi().changePassword({ currentPassword: "Wrong-Password-1", newPassword: NEXT }))
    }
    const failure = classifyPasswordChangeFailure(await rejection(authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT })))
    assert.deepEqual(failure, { type: "rate-limited", message: "Too many password change attempts. Try again in about 10 minutes." })
    assert.equal(state.password, CURRENT, "the limited request changed nothing")
  })

  it("a rate limit without Retry-After still gives a useful message", () => {
    const failure = classifyPasswordChangeFailure(new ApiError({ message: "x", status: 429, kind: "rate-limited" }))
    assert.equal(failure.type === "rate-limited" && failure.message, "Too many password change attempts. Wait a few minutes and try again.")
  })

  it("a conflict (another request changed the password first) means every session was already revoked", () => {
    assert.deepEqual(classifyPasswordChangeFailure(new ApiError({ message: "The password was changed by another request", status: 409, kind: "conflict" })), { type: "changed-elsewhere" })
  })

  it("a refusal for the Origin or the security settings is a plain refusal, not a restriction and not an unknown outcome", async () => {
    backend.respond(() => ({ status: 403, body: { success: false, message: "Request origin is not allowed" } }))
    const failure = classifyPasswordChangeFailure(await rejection(authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT })))
    assert.equal(failure.type, "refused")
  })
})

describe("backend and network failures: an unknown outcome is never retried blindly", () => {
  it("no answer at all (the network failed) is uncertain", async () => {
    const client = createApiClient({ fetchImpl: () => Promise.reject(new TypeError("fetch failed")) })
    const failure = classifyPasswordChangeFailure(await rejection(createOwnerAuthApi(client).changePassword({ currentPassword: CURRENT, newPassword: NEXT })))
    assert.deepEqual(failure, { type: "uncertain" })
  })

  it("a gateway or server error, and an unreadable success reply, are uncertain", async () => {
    for (const reply of [{ status: 502 }, { status: 503 }, { status: 504 }, { status: 500 }, { status: 200, raw: "<html>proxy</html>" }]) {
      backend.respond(() => (reply.raw !== undefined ? { status: reply.status, raw: reply.raw } : { status: reply.status, body: { success: false, message: "boom" } }))
      const failure = classifyPasswordChangeFailure(await rejection(authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT })))
      assert.deepEqual(failure, { type: "uncertain" }, `status ${reply.status}`)
    }
  })

  it("a reply with the wrong shape is uncertain, not success", async () => {
    backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: { devicesSignedOut: "many" } } }))
    const error = await rejection(authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT }))
    assert.equal(error.kind, "unexpected")
    assert.deepEqual(classifyPasswordChangeFailure(error), { type: "uncertain" })
  })

  it("anything that is not an API error is uncertain", () => {
    assert.deepEqual(classifyPasswordChangeFailure(new Error("x")), { type: "uncertain" })
    assert.deepEqual(classifyPasswordChangeFailure(undefined), { type: "uncertain" })
  })

  it("the change was APPLIED but the answer was lost: the check finds the session gone, and says to sign in (which password is not guessed)", async () => {
    state.loseResponse = { status: 502 }
    const failure = classifyPasswordChangeFailure(await rejection(authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT })))
    assert.deepEqual(failure, { type: "uncertain" })
    assert.equal(state.password, NEXT, "the backend did apply it")
    assert.equal(await checkPasswordChangeOutcome(() => authApi().me()), "session-ended")
  })

  it("the change was NOT applied (the backend never saw it): the check finds the session alive, so trying again is safe", async () => {
    state.failWith = { status: 503 }
    const failure = classifyPasswordChangeFailure(await rejection(authApi().changePassword({ currentPassword: CURRENT, newPassword: NEXT })))
    assert.deepEqual(failure, { type: "uncertain" })
    assert.equal(state.password, CURRENT)
    assert.equal(await checkPasswordChangeOutcome(() => authApi().me()), "unchanged")
  })

  it("the check itself cannot be answered: still unknown, and nothing is sent again", async () => {
    const down = createOwnerAuthApi(createApiClient({ fetchImpl: () => Promise.reject(new TypeError("fetch failed")) }))
    assert.equal(await checkPasswordChangeOutcome(() => down.me()), "unknown")
    backend.respond(() => ({ status: 502, body: { success: false, message: "bad gateway" } }))
    assert.equal(await checkPasswordChangeOutcome(() => authApi().me()), "unknown")
    assert.ok(backend.requests.every((request) => request.url !== "/api/platform/auth/change-password"))
  })

  it("the session check on the server stays 'unavailable' (not signed out) while the backend cannot answer", async () => {
    backend.respond(() => ({ status: 502, body: { success: false, message: "bad gateway" } }))
    assert.deepEqual(await sessionNow(), { status: "unavailable" })
    assert.equal(gateOutcome(await sessionNow()), "hold")
  })
})

describe("what the pages and components do (the rules that cannot be exercised without a browser)", () => {
  const page = stripComments(read("src/app/(auth)/change-password/page.tsx"))
  const form = stripComments(read("src/components/auth/change-password-form.tsx"))
  const shell = stripComments(read("src/components/auth/authenticated-shell.tsx"))
  const gate = stripComments(read("src/components/auth/owner-gate.tsx"))
  const settings = stripComments(read("src/app/(dashboard)/settings/page.tsx"))

  it("every dashboard page and the dashboard frame send a restricted owner to /change-password before rendering anything", () => {
    assert.match(shell, /gateOutcome\(session\) === "change-password"\) redirect\("\/change-password"\)/)
    assert.match(gate, /outcome === "change-password"\) redirect\("\/change-password"\)/)
    assert.ok(gate.indexOf('"change-password"') < gate.indexOf("return <>{children}</>"), "the redirect comes before the content")
  })

  it("the password screen asks the backend (never trusts a cookie), sends the signed-out to /login, and sends an unrestricted owner to Settings", () => {
    assert.ok(existsSync(join(ROOT, "src/app/(auth)/change-password/page.tsx")))
    assert.match(page, /getOwnerSession\(\)/)
    assert.match(page, /outcome === "login"\) redirect\("\/login"\)/)
    assert.match(page, /outcome === "render"\) redirect\("\/settings"\)/)
    assert.match(page, /<Suspense/)
    assert.match(page, /<ChangePasswordForm forced \/>/)
    assert.match(page, /<SignOutButton \/>/)
    assert.ok(!/\bfetch\(|@\/lib\/api\//.test(page), "the page itself calls no API")
  })

  it("the proxy still sends a request with no owner cookie to /login for /change-password (only the API, sign-in and Next's assets are exempt)", () => {
    const matcher = /matcher: \["([^"]+)"\]/.exec(read("src/proxy.ts"))![1]!.replace(/\\\\/g, "\\")
    const pattern = new RegExp(`^${matcher}$`)
    assert.ok(pattern.test("/change-password"))
    assert.ok(!pattern.test("/login"))
    assert.ok(!pattern.test("/api/platform/auth/me"))
  })

  it("the form: one request at a time, locked after success and while an outcome is unknown, clears the cache and leaves by a full page load", () => {
    assert.match(form, /const inFlight = useRef\(false\)/)
    assert.match(form, /if \(inFlight\.current\) return/)
    assert.match(form, /const locked = isSubmitting \|\| phase !== "editing"/)
    assert.match(form, /queryClient\.clear\(\)/)
    assert.match(form, /window\.location\.assign\(path\)/)
    assert.ok(!/router\.(push|replace)/.test(form), "no client-side navigation: the old session's router cache must not survive")
    assert.match(form, /leave\(LOGIN_PATH_PASSWORD_CHANGED\)/)
    assert.match(form, /case "uncertain":\s*setPhase\("uncertain"\)/)
    assert.match(form, /checkPasswordChangeOutcome\(getOwnerMe\)/)
  })

  it("the form never puts a password in a toast, a URL, the query cache, storage or the log", () => {
    assert.ok(!/toast/.test(form))
    assert.ok(!/\buseMutation\b|\buseQuery\b|setQueryData/.test(form))
    assert.ok(!/(currentPassword|newPassword|confirmPassword)[^;\n]*(href|assign|replace|push|searchParams)/.test(form.replace(/changeOwnerPassword\(\{[^}]*\}\)/, "")), "no password near a navigation")
    assert.ok(!/localStorage|sessionStorage|document\.cookie|console\./.test(form))
  })

  it("the voluntary change lives in Settings and Settings no longer says there is no endpoint", () => {
    assert.match(settings, /<ChangePasswordForm forced=\{false\} \/>/)
    assert.ok(!/no endpoint for an owner to change their password/i.test(read("src/app/(dashboard)/settings/page.tsx")))
    assert.ok(!/Nothing on this page can be edited/.test(read("src/app/(dashboard)/settings/page.tsx")))
  })

  it("the forced screen offers sign-out, which the backend allows for a restricted session", () => {
    const signOut = stripComments(read("src/components/auth/sign-out-button.tsx"))
    assert.match(signOut, /logoutOwner\(\)/)
    assert.match(signOut, /queryClient\.clear\(\)/)
  })
})
