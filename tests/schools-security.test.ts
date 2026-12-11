import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test"
import { QueryClient } from "@tanstack/react-query"
import { ApiError, createApiClient } from "../src/lib/api/client.ts"
import { createSchoolsApi } from "../src/lib/api/schools.ts"
import { gateOutcome } from "../src/lib/auth/gate.ts"
import { handlePlatformProxy } from "../src/lib/platform-proxy/handler.ts"
import { fetchOwnerSession } from "../src/lib/platform-proxy/session.ts"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"
import { REGISTRATION_CODE_PREFIX, school, schoolsResponder, uuid, type MockSchool } from "./helpers/schools-backend.ts"

const PORTAL = "http://localhost:3001"
const ROOT = join(import.meta.dirname, "..")
let backend: MockBackend
let schools: MockSchool[]
const env = (): Record<string, string | undefined> => ({ NODE_ENV: "test", PLATFORM_API_URL: backend.origin, PLATFORM_ADMIN_URL: PORTAL })

function browserFetch(token: string | null): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), PORTAL)
    const headers = new Headers(init?.headers)
    if (init?.method && init.method !== "GET") headers.set("Origin", PORTAL)
    if (token !== null) headers.set("Cookie", `owner_session=${token}`)
    return handlePlatformProxy(new Request(url, { method: init?.method ?? "GET", headers, body: init?.body ?? undefined }), url.pathname.slice("/api/platform/".length).split("/"), { env: env() })
  }) as typeof fetch
}

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
beforeEach(() => {
  schools = [school(1), school(2)]
  backend.requests.length = 0
  backend.respond(schoolsResponder({ cookie: "owner_session", adminOrigin: PORTAL, schools }))
})

const sentinelNames = () => schools.flatMap((s) => [s.name, s.code, s.id, ...s.admins.map((a) => a.email)])

describe("unauthenticated, expired and revoked sessions never receive school data", () => {
  const routes = ["schools", `schools/${uuid(1)}`, `schools/${uuid(1)}/subscription`, `schools/${uuid(1)}/admins`, "schools?search=sentinel"]

  for (const [label, token] of [["no cookie", null], ["a revoked or expired token", "f".repeat(64)], ["a malformed token", "not-a-token"]] as const) {
    it(`answers 401 with no school data for ${label}`, async () => {
      for (const route of routes) {
        const client = createSchoolsApi(createApiClient({ fetchImpl: browserFetch(token) }))
        const call = route.startsWith("schools?") ? client.list({ search: "sentinel" }) : route === "schools" ? client.list({}) : route.endsWith("subscription") ? client.getSubscription(uuid(1)) : route.endsWith("admins") ? client.listAdmins(uuid(1)) : client.get(uuid(1))
        await assert.rejects(call, (error: unknown) => {
          assert.ok(error instanceof ApiError)
          assert.equal(error.kind, "unauthorized")
          const text = JSON.stringify(error, Object.getOwnPropertyNames(error))
          for (const secret of sentinelNames()) assert.ok(!text.includes(secret), `${route} leaked ${secret}`)
          return true
        })
      }
    })
  }

  it("the proxy's raw answer for a rejected session carries none of the school data either", async () => {
    for (const token of [null, "f".repeat(64)]) {
      const headers = new Headers()
      if (token) headers.set("Cookie", `owner_session=${token}`)
      const response = await handlePlatformProxy(new Request(`${PORTAL}/api/platform/schools`, { headers }), ["schools"], { env: env() })
      const text = await response.text()
      assert.equal(response.status, 401)
      assert.equal(response.headers.get("cache-control"), "no-store")
      for (const secret of sentinelNames()) assert.ok(!text.includes(secret))
    }
  })

  it("a session revoked while the page is open ends the next request: one sign-out redirect, no data", async () => {
    let unauthorized = 0
    const api = createSchoolsApi(createApiClient({ fetchImpl: browserFetch(OWNER_TOKEN), onUnauthorized: () => void unauthorized++ }))
    assert.equal((await api.list({})).total, 2)
    // the owner is signed out elsewhere: the backend now rejects the same cookie
    backend.respond(() => ({ status: 401, body: { success: false, message: "Authentication required" } }))
    await assert.rejects(api.list({}), (e: unknown) => e instanceof ApiError && e.kind === "unauthorized")
    await assert.rejects(api.get(uuid(1)), (e: unknown) => e instanceof ApiError && e.kind === "unauthorized")
    assert.equal(unauthorized, 2, "each 401 triggers the full-page sign-out handler")
  })

  it("a refused request is not retried into a different outcome: a forbidden or invalid-origin write changes nothing", async () => {
    const wrongOrigin: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), PORTAL)
      const headers = new Headers(init?.headers)
      headers.set("Origin", "https://evil.example")
      headers.set("Cookie", `owner_session=${OWNER_TOKEN}`)
      return handlePlatformProxy(new Request(url, { method: init?.method ?? "GET", headers, body: init?.body ?? undefined }), url.pathname.slice("/api/platform/".length).split("/"), { env: env() })
    }) as typeof fetch
    const api = createSchoolsApi(createApiClient({ fetchImpl: wrongOrigin }))
    await assert.rejects(api.suspend(uuid(1)), (e: unknown) => e instanceof ApiError && e.kind === "forbidden")
    assert.equal(schools[0]!.status, "ACTIVE")
  })
})

describe("the page gate and the server-side session check", () => {
  it("renders real-data pages only for a session the backend confirmed", async () => {
    assert.equal(gateOutcome({ status: "authenticated", owner: { id: "1", email: "o@x.example", name: "O", mustChangePassword: false } }), "render")
    assert.equal(gateOutcome({ status: "unauthenticated" }), "login")
    assert.equal(gateOutcome({ status: "unavailable" }), "hold")
  })

  it("asks the backend about the session and treats anything but a 200 owner as no access", async () => {
    // cookie PRESENT but rejected by the backend: not authenticated (presence proves nothing)
    assert.deepEqual(await fetchOwnerSession("f".repeat(64), { env: env() }), { status: "unauthenticated" })
    const asked = backend.requests.map((r) => r.url)
    assert.deepEqual(asked, ["/api/platform/auth/me"])
    // the schools routes were never asked for while checking the session
    assert.ok(!asked.some((url) => url.startsWith("/api/platform/schools")))
    assert.equal(gateOutcome(await fetchOwnerSession("f".repeat(64), { env: env() })), "login")
    assert.equal(gateOutcome(await fetchOwnerSession(OWNER_TOKEN, { env: env() })), "render")
    backend.respond(() => ({ status: 503, body: { success: false, message: "down" } }))
    assert.equal(gateOutcome(await fetchOwnerSession(OWNER_TOKEN, { env: env() })), "hold")
  })
})

// ---- static guarantees about the source: what the pages and components are allowed to do ----

function sources(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...sources(full))
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full)
  }
  return out
}
const read = (file: string) => readFileSync(file, "utf8")
const rel = (file: string) => relative(ROOT, file)
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")

// The files that make up the three integrated flows. The edit and subscription dialogs, the demo-status hook and the old field groups are mock-era files that no
// page imports any more (they are kept for later phases), so they are deliberately not part of this list.
const LIVE_COMPONENTS = [
  "create-school-fields",
  "create-school-form",
  "created-school-result",
  "generate-registration-code",
  "registration-code-panel",
  "school-actions-menu",
  "school-badges",
  "school-detail-actions",
  "school-detail-sections",
  "school-detail-view",
  "school-registration-section",
  "school-status-confirm",
  "schools-browser",
  "schools-table",
].map((name) => join(ROOT, "src/components/schools", `${name}.tsx`))
const PAGES = [join(ROOT, "src/app/(dashboard)/schools/page.tsx"), join(ROOT, "src/app/(dashboard)/schools/new/page.tsx"), join(ROOT, "src/app/(dashboard)/schools/[id]/page.tsx")]
const LIVE_LIB = [join(ROOT, "src/lib/api/schools.ts"), ...sources(join(ROOT, "src/lib/schools")), join(ROOT, "src/lib/validations/platform-school.ts")]
const ALL_LIVE = [...LIVE_COMPONENTS, ...PAGES, ...LIVE_LIB]

describe("source guarantees for the integrated flows", () => {
  it("every school page renders inside the owner gate and fetches no school data on the server", () => {
    for (const page of PAGES) {
      const code = stripComments(read(page))
      assert.match(code, /<OwnerGate>/, `${rel(page)} must render inside <OwnerGate>`)
      assert.match(code, /<Suspense/, `${rel(page)} must read request data inside <Suspense>`)
      assert.ok(!/\bfetch\(/.test(code), `${rel(page)} must not fetch on the server`)
      assert.ok(!/schoolsApi|createSchoolsApi/.test(code), `${rel(page)} must not call the schools API on the server`)
      assert.ok(!/generateStaticParams|generateMetadata/.test(code), `${rel(page)} must not derive static params or metadata from school data`)
      assert.ok(!/from "@\/lib\/api\/schools"/.test(code) || /import \{ isSchoolId \} from "@\/lib\/api\/schools"/.test(code), `${rel(page)} may import only isSchoolId from the schools API`)
    }
  })

  it("nothing in the three flows reads mock data or the demo status store", () => {
    for (const file of ALL_LIVE) {
      const code = stripComments(read(file))
      assert.ok(!/mock-data|lib\/data\/|use-demo-school-status|DEMO_|demoSchools/.test(code), `${rel(file)} must not use mock data`)
    }
  })

  it("nothing in the three flows touches browser storage, cookies, console or a backend URL", () => {
    for (const file of ALL_LIVE) {
      const code = stripComments(read(file))
      assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(code), `${rel(file)} must not use browser storage or cookies`)
      assert.ok(!/\bconsole\.(log|info|warn|error|debug|trace)\(/.test(code), `${rel(file)} must not log`)
      assert.ok(!/PLATFORM_API_URL|NEXT_PUBLIC_/.test(code), `${rel(file)} must not know the backend URL`)
      assert.ok(!/["'`]https?:\/\//.test(code), `${rel(file)} must not contain an absolute URL`)
      assert.ok(!/\bfetch\(/.test(code), `${rel(file)} must not call fetch directly (use the shared API client)`)
    }
  })

  it("no school flow handles a temporary password any more (creation issues a registration code; only the administrator reset issues a password)", () => {
    const mentions = ALL_LIVE.filter((file) => /temporaryPassword/.test(stripComments(read(file)))).map(rel).sort()
    assert.deepEqual(mentions, [])
  })

  it("the registration code is mentioned only where it is received and displayed", () => {
    const mentions = ALL_LIVE.filter((file) => /registrationCode/.test(stripComments(read(file)))).map(rel).sort()
    assert.deepEqual(mentions, [
      "src/components/schools/created-school-result.tsx",
      "src/components/schools/generate-registration-code.tsx",
      "src/components/schools/registration-code-panel.tsx",
      "src/lib/api/schools.ts",
      "src/lib/schools/invitation.ts",
    ])
  })

  it("the code is never toasted, put in a URL or a router call, and the screens that hold it drop it and warn before the tab is left", () => {
    for (const file of ["created-school-result", "generate-registration-code", "registration-code-panel", "school-registration-section"]) {
      const code = stripComments(read(join(ROOT, "src/components/schools", `${file}.tsx`)))
      assert.ok(!/toast[.\w]*\([^)]*registrationCode/.test(code), `${file} must not toast the code`)
      assert.ok(!/router\.(push|replace)\([^)]*registrationCode|href=\{[^}]*registrationCode/.test(code), `${file} must not put the code in a URL`)
    }
    const generator = stripComments(read(join(ROOT, "src/components/schools/generate-registration-code.tsx")))
    assert.match(generator, /setIssued\(null\)/)
    assert.match(generator, /beforeunload/)
    assert.match(generator, /inFlight/)
    assert.match(stripComments(read(join(ROOT, "src/components/schools/created-school-result.tsx"))), /beforeunload/)
    assert.ok(!/registrationCode|generateInvitation/.test(stripComments(read(join(ROOT, "src/components/schools/school-registration-section.tsx")))), "the status section (a query) never touches the code")
  })

  it("creating a school or generating a code is not a query or a mutation, so the code can never be in a React Query cache", () => {
    for (const file of ["create-school-form", "created-school-result", "generate-registration-code", "registration-code-panel"]) {
      const code = stripComments(read(join(ROOT, "src/components/schools", `${file}.tsx`)))
      assert.ok(!/\buseMutation\b|\buseQuery\b|setQueryData|setQueriesData|\.(fetchQuery|prefetchQuery|ensureQueryData)\(/.test(code), `${file} must not use a query or mutation`)
    }
    assert.ok(!/setQueryData|setQueriesData/.test(ALL_LIVE.map((f) => stripComments(read(f))).join("\n")), "nothing writes cache entries by hand")
  })

  it("the schools API module keeps no state of its own (no module-level cache or store)", () => {
    const code = stripComments(read(join(ROOT, "src/lib/api/schools.ts")))
    assert.ok(!/^(let|var) /m.test(code))
    assert.ok(!/new Map\(|new WeakMap\(|new Set\(/.test(code))
  })
})

describe("the registration code stays out of logs, caches and error text", () => {
  const consoleMethods = ["log", "info", "warn", "error", "debug", "trace"] as const
  let spies: Array<ReturnType<typeof mock.method>>
  beforeEach(() => {
    spies = consoleMethods.map((method) => mock.method(console, method, () => undefined))
  })
  afterEach(() => mock.restoreAll())

  const loggedText = () => spies.flatMap((spy) => spy.mock.calls.map((call) => call.arguments.map((arg: unknown) => (typeof arg === "string" ? arg : JSON.stringify(arg, Object.getOwnPropertyNames(arg ?? {}))))).flat()).join("\n")

  const body = {
    schoolName: "Logging Test",
    shortCode: "LOGGING-1",
    schoolType: "PRIMARY",
    subscriptionPlan: "starter",
    subscriptionStatus: "TRIAL",
    subscriptionStartDate: "2026-12-06",
    subscriptionEndDate: "2027-12-06",
  } as const

  it("creating a school and generating codes log nothing that contains a code or the session token, on success or on failure", async () => {
    const api = createSchoolsApi(createApiClient({ fetchImpl: browserFetch(OWNER_TOKEN) }))
    await api.create(body)
    await api.create(body).catch(() => undefined) // duplicate code
    await api.create({ ...body, shortCode: "LOGGING-2", schoolName: "" }).catch(() => undefined) // validation
    const created = schools.find((s) => s.code === "LOGGING-1")!
    await api.revokeInvitation(created.id)
    await api.generateInvitation(created.id)
    await api.generateInvitation(created.id).catch(() => undefined) // 409 INVITATION_PENDING
    backend.respond(() => ({ status: 502, body: { success: false, message: "bad gateway" } }))
    await api.create({ ...body, shortCode: "LOGGING-3" }).catch(() => undefined)
    const text = loggedText()
    assert.ok(!text.includes(REGISTRATION_CODE_PREFIX), "registration code in a log")
    assert.ok(!text.includes(OWNER_TOKEN), "session token in a log")
  })

  it("the creation response is marked no-store by the proxy, so no intermediary or browser cache keeps the code", async () => {
    const headers = new Headers({ Cookie: `owner_session=${OWNER_TOKEN}`, Origin: PORTAL, "Content-Type": "application/json" })
    const response = await handlePlatformProxy(new Request(`${PORTAL}/api/platform/schools`, { method: "POST", headers, body: JSON.stringify(body) }), ["schools"], { env: env() })
    assert.equal(response.status, 201)
    assert.equal(response.headers.get("cache-control"), "no-store")
    assert.ok((await response.text()).includes(REGISTRATION_CODE_PREFIX), "the browser does receive it, once, in the response body")
  })

  it("no query or mutation cache entry exists after creating, listing and changing schools through the client", async () => {
    // The components use react-query only for lists, details and suspend/reactivate. Reproduce exactly that and look at what the cache holds.
    const queryClient = new QueryClient()
    const api = createSchoolsApi(createApiClient({ fetchImpl: browserFetch(OWNER_TOKEN) }))
    await queryClient.fetchQuery({ queryKey: ["platform", "schools", "list", {}], queryFn: () => api.list({}) })
    await queryClient.fetchQuery({ queryKey: ["platform", "schools", "detail", uuid(1)], queryFn: () => api.get(uuid(1)) })
    await api.create(body)
    const everything = JSON.stringify(queryClient.getQueryCache().getAll().map((q) => ({ key: q.queryKey, data: q.state.data }))) + JSON.stringify(queryClient.getMutationCache().getAll())
    assert.ok(!everything.includes(REGISTRATION_CODE_PREFIX))
    assert.ok(!everything.includes(OWNER_TOKEN))
    queryClient.clear()
    assert.equal(queryClient.getQueryCache().getAll().length, 0, "sign-out clears everything held")
  })

  it("an API error never carries request data or a code", async () => {
    const api = createSchoolsApi(createApiClient({ fetchImpl: browserFetch(OWNER_TOKEN) }))
    await api.create(body)
    const error = await api.create(body).catch((e: unknown) => e)
    assert.ok(error instanceof ApiError)
    assert.ok(!JSON.stringify(error, Object.getOwnPropertyNames(error)).includes(REGISTRATION_CODE_PREFIX))
    assert.ok(!error.message.includes("Logging Test"))
  })
})
