import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { after, before, beforeEach, describe, it } from "node:test"
import { createAnalyticsApi } from "../src/lib/api/analytics.ts"
import { createAuditApi } from "../src/lib/api/audit.ts"
import { createHealthApi } from "../src/lib/api/health.ts"
import { createSchoolAdminsApi } from "../src/lib/api/school-admins.ts"
import { createSchoolsApi } from "../src/lib/api/schools.ts"
import { createSubscriptionsApi } from "../src/lib/api/subscriptions.ts"
import { navItems } from "../src/lib/navigation.ts"
import { clientFor } from "./helpers/browser.ts"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"
import { healthyHealth, opsResponder } from "./helpers/ops-backend.ts"
import { school, uuid, type MockSchool } from "./helpers/schools-backend.ts"

// Phase 4C: guarantees that hold for the WHOLE portal, not one flow.

const PORTAL = "http://localhost:3001"
const ROOT = join(import.meta.dirname, "..")
const SRC = join(ROOT, "src")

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

const DASHBOARD = join(SRC, "app/(dashboard)")
const PAGES = sources(DASHBOARD).filter((file) => file.endsWith("/page.tsx"))
// Everything that runs in the browser or renders owner data. The API client, the proxy, session code and the login form are the only places allowed to call fetch or
// know the backend, and are checked by their own tests.
const OWNER_UI = [
  ...sources(join(SRC, "components")).filter((file) => !file.includes("/components/auth/login-form")),
  ...sources(join(SRC, "hooks")),
  ...sources(DASHBOARD),
  ...sources(join(SRC, "lib/schools")),
  ...sources(join(SRC, "lib/analytics")),
  ...sources(join(SRC, "lib/audit")),
  ...sources(join(SRC, "lib/health")),
  ...["schools", "school-admins", "subscriptions", "analytics", "audit", "health"].map((name) => join(SRC, `lib/api/${name}.ts`)),
  join(SRC, "lib/validations/platform-school.ts"),
  join(SRC, "lib/validations/platform-subscription.ts"),
]

describe("every dashboard page is gated and fetches nothing on the server", () => {
  it("finds the pages this phase covers", () => {
    const names = PAGES.map((p) => relative(DASHBOARD, p)).sort()
    assert.deepEqual(names, ["analytics/page.tsx", "audit-logs/page.tsx", "overview/page.tsx", "schools/[id]/page.tsx", "schools/new/page.tsx", "schools/page.tsx", "settings/page.tsx", "subscriptions/page.tsx", "system-health/page.tsx"])
  })

  for (const page of PAGES) {
    it(`${relative(DASHBOARD, page)} renders inside <Suspense><OwnerGate> and calls no API`, () => {
      const code = stripComments(read(page))
      assert.match(code, /<Suspense/)
      assert.match(code, /<OwnerGate>/)
      assert.ok(code.indexOf("<Suspense") < code.indexOf("<OwnerGate>"), "OwnerGate must be inside Suspense")
      assert.ok(!/\bfetch\(/.test(code), "no server fetch")
      assert.ok(!/@\/lib\/api\//.test(code) || /import \{ isSchoolId \} from "@\/lib\/api\/schools"/.test(code), "pages import no API module (only isSchoolId)")
      assert.ok(!/generateStaticParams|generateMetadata/.test(code))
      assert.ok(!/["']use cache["']/.test(code), "owner pages are never cached")
    })
  }

  it("the dashboard layout is itself behind the session check", () => {
    const layout = stripComments(read(join(DASHBOARD, "layout.tsx")))
    assert.match(layout, /<AuthenticatedShell>/)
    assert.match(layout, /<Suspense/)
  })
})

describe("the whole owner UI is free of mock data, storage, logging and direct backend access", () => {
  it("no mock-era code is left", () => {
    for (const dir of ["lib/data", "lib/mock-data", "types", "components/users"]) assert.ok(!existsSync(join(SRC, dir)), `src/${dir} must be gone`)
    for (const file of sources(SRC)) {
      const code = stripComments(read(file))
      assert.ok(!/@\/types"|mock-data|@\/lib\/data\/|use-demo-school-status|DemoBadge|DemoBanner|demoSchools|\bdemo=/.test(code), `${rel(file)} references mock-era code`)
    }
  })

  it("no placeholder money: no currency formatting, price or payment components", () => {
    for (const file of OWNER_UI) {
      const code = stripComments(read(file))
      assert.ok(!/formatCurrency|CircleDollarSign|Wallet|PlaceholderPrice|monthlyRevenue|outstandingPayments/.test(code), `${rel(file)} shows money`)
    }
  })

  it("no browser storage, cookies, console, fetch or absolute URL", () => {
    for (const file of OWNER_UI) {
      const code = stripComments(read(file))
      assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(code), `${rel(file)} uses browser storage`)
      assert.ok(!/\bconsole\.(log|info|warn|error|debug|trace)\(/.test(code), `${rel(file)} logs`)
      assert.ok(!/PLATFORM_API_URL|NEXT_PUBLIC_/.test(code), `${rel(file)} knows the backend URL`)
      assert.ok(!/["'`]https?:\/\//.test(code), `${rel(file)} has an absolute URL`)
      assert.ok(!/\bfetch\(/.test(code), `${rel(file)} calls fetch directly`)
      assert.ok(!/\bnew XMLHttpRequest|axios|navigator\.sendBeacon/.test(code), `${rel(file)} uses another transport`)
    }
  })

  it("every owner query goes through the shared owner policy (no stale reuse, no persistence)", () => {
    for (const file of OWNER_UI.filter((f) => f.endsWith(".tsx") || f.includes("/hooks/"))) {
      const code = stripComments(read(file))
      if (!/\buseQuery\(/.test(code)) continue
      assert.ok(/OWNER_QUERY_OPTIONS|OWNER_DATA_STALE_MS/.test(code), `${rel(file)} has a useQuery without the owner policy`)
    }
    for (const file of sources(SRC)) assert.ok(!/persistQueryClient|createSyncStoragePersister|createAsyncStoragePersister|placeholderData:\s*\(?\s*\)?\s*=>\s*initial/.test(read(file)), `${rel(file)} persists the cache`)
  })

  it("sign-out clears every cached query", () => {
    assert.match(read(join(SRC, "components/layout/user-menu.tsx")), /queryClient\.clear\(\)/)
  })
})

describe("the temporary password", () => {
  const mentions = () => sources(SRC).filter((file) => /temporaryPassword/.test(stripComments(read(file)))).map(rel).sort()

  it("is mentioned only where it is received and shown", () => {
    assert.deepEqual(mentions(), ["src/components/admins/admin-reset-password.tsx", "src/components/schools/created-school-result.tsx", "src/lib/api/school-admins.ts", "src/lib/api/schools.ts"])
  })

  it("is never produced by a query or a mutation, written to a cache, a toast, a URL or a router", () => {
    for (const name of ["src/components/admins/admin-reset-password.tsx", "src/components/schools/create-school-form.tsx", "src/components/schools/created-school-result.tsx"]) {
      const code = stripComments(read(join(ROOT, name)))
      assert.ok(!/\buseMutation\b|\buseQuery\b|useSuspenseQuery|setQueryData|setQueriesData|\.(fetchQuery|prefetchQuery|ensureQueryData)\(/.test(code), `${name} must use a plain request`)
      assert.ok(!/toast[.\w]*\([^)]*temporaryPassword/.test(code), `${name} must not toast the password`)
      assert.ok(!/router\.(push|replace)\([^)]*temporaryPassword|href=\{[^}]*temporaryPassword/.test(code), `${name} must not put the password in a URL`)
    }
    assert.ok(!/setQueryData|setQueriesData/.test(OWNER_UI.map((f) => stripComments(read(f))).join("\n")), "nothing writes cache entries by hand")
  })

  it("the reset screen drops the password when it is closed or unmounted, and warns before the tab is left", () => {
    const code = stripComments(read(join(SRC, "components/admins/admin-reset-password.tsx")))
    assert.match(code, /setResult\(null\)/)
    assert.match(code, /beforeunload/)
    assert.match(code, /inFlight/)
  })

  it("the administrator list and details components never receive it (they use records without the field)", () => {
    for (const name of ["admin-details-dialog", "school-admins-section", "admin-status-confirm"]) assert.ok(!/temporaryPassword/.test(read(join(SRC, "components", name.startsWith("school") ? "schools" : "admins", `${name}.tsx`))))
  })
})

describe("navigation", () => {
  it("every nav link has a page, and there is no Users page", () => {
    for (const item of navItems) assert.ok(existsSync(join(DASHBOARD, item.href.slice(1), "page.tsx")), `${item.href} has no page`)
    assert.ok(!navItems.some((item) => item.href === "/users"))
    assert.deepEqual(navItems.map((i) => i.href), ["/overview", "/schools", "/subscriptions", "/analytics", "/audit-logs", "/system-health", "/settings"])
  })

  it("no dead 'coming soon' or disabled placeholder controls are left in the shell or pages", () => {
    for (const file of [...sources(join(SRC, "components/layout")), ...PAGES]) {
      const code = stripComments(read(file))
      assert.ok(!/coming soon|not available yet|Demo data|placeholder data/i.test(code), `${rel(file)} has placeholder wording`)
      assert.ok(!/<(Input|Button|Switch|Select)\b[^>]*\bdisabled(?=[\s/>])(?![={])/.test(code), `${rel(file)} has an always-disabled control`)
    }
  })
})

describe("every browser call is a relative same-origin /api/platform request", () => {
  let backend: MockBackend
  let schools: MockSchool[]
  before(async () => {
    backend = await startMockBackend()
  })
  after(async () => {
    await backend.close()
  })
  beforeEach(() => {
    schools = [school(1)]
    backend.respond(opsResponder({ cookie: "owner_session", adminOrigin: PORTAL, schools, audit: [], health: healthyHealth(), sessions: new Map() }))
  })

  it("every API module used by the pages requests only /api/platform/... paths", async () => {
    const seen: string[] = []
    const client = clientFor(backend, OWNER_TOKEN, { seen })
    const id = uuid(1)
    const admin = schools[0]!.admins[0]!.id
    await createSchoolsApi(client).list({ limit: 5 })
    await createSchoolsApi(client).get(id)
    await createSubscriptionsApi(client).get(id)
    await createSubscriptionsApi(client).extend(id, { days: 5 })
    await createSchoolAdminsApi(client).list(id)
    await createSchoolAdminsApi(client).get(id, admin)
    await createSchoolAdminsApi(client).deactivate(id, admin)
    await createSchoolAdminsApi(client).reactivate(id, admin)
    await createSchoolAdminsApi(client).resetPassword(id, admin)
    await createAnalyticsApi(client).get(12)
    await createAuditApi(client).list({ limit: 25, offset: 0 })
    await createHealthApi(client).get()
    assert.ok(seen.length >= 12)
    for (const path of seen) {
      assert.ok(path.startsWith("/api/platform/"), `${path} is not a same-origin proxy path`)
      assert.ok(!/^[a-z]+:\/\//i.test(path) && !path.startsWith("//"), `${path} is absolute`)
    }
  })
})
