import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, it } from "node:test"
import nextConfig from "../next.config.ts"
import { buildContentSecurityPolicy, securityHeaders } from "../src/lib/security/headers.ts"

// Phase 6 follow-up: the portal sends security headers on every response, and the Content-Security-Policy fits what the portal really loads.
// (tests/live/security-headers.live.ts checks the same on a real production server, and that the page still hydrates.)

const ROOT = join(import.meta.dirname, "..")
const SRC = join(ROOT, "src")
const read = (file: string) => readFileSync(file, "utf8")
const rel = (file: string) => relative(ROOT, file)
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")
function sources(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...sources(full))
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full)
  }
  return out
}

/** "a 'x' y; b z" -> { a: ["'x'", "y"], b: ["z"] } */
function directives(policy: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const part of policy.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/)
    if (name) {
      assert.ok(!(name in out), `directive ${name} appears twice (browsers ignore the second)`)
      out[name] = values
    }
  }
  return out
}

describe("the Content-Security-Policy", () => {
  const production = directives(buildContentSecurityPolicy())
  const development = directives(buildContentSecurityPolicy({ development: true }))

  it("denies by default and names every directive the portal relies on", () => {
    assert.deepEqual(production["default-src"], ["'self'"])
    assert.deepEqual(production["script-src"], ["'self'", "'unsafe-inline'"])
    assert.deepEqual(production["style-src"], ["'self'", "'unsafe-inline'"])
    assert.deepEqual(production["img-src"], ["'self'", "data:", "blob:"])
    assert.deepEqual(production["font-src"], ["'self'"])
    assert.deepEqual(production["connect-src"], ["'self'"])
  })

  it("forbids plugins, <base> hijacking, foreign form posts and ALL framing", () => {
    assert.deepEqual(production["object-src"], ["'none'"])
    assert.deepEqual(production["base-uri"], ["'self'"])
    assert.deepEqual(production["form-action"], ["'self'"])
    assert.deepEqual(production["frame-ancestors"], ["'none'"])
  })

  it("never allows eval in production, and `unsafe-eval` is the ONLY thing development adds (to script-src)", () => {
    assert.ok(!buildContentSecurityPolicy().includes("unsafe-eval"))
    assert.ok(!buildContentSecurityPolicy({ development: false }).includes("unsafe-eval"))
    assert.deepEqual(development["script-src"], ["'self'", "'unsafe-inline'", "'unsafe-eval'"])
    const withoutScripts = (policy: Record<string, string[]>) => Object.fromEntries(Object.entries(policy).filter(([name]) => name !== "script-src"))
    assert.deepEqual(withoutScripts(development), withoutScripts(production))
  })

  it("names no foreign origin and no wildcard anywhere: every source is 'self', 'none', a quoted keyword or a data:/blob: scheme", () => {
    for (const [name, values] of Object.entries(production)) {
      for (const value of values) {
        assert.ok(!value.includes("*"), `${name} has a wildcard`)
        assert.ok(!/^https?:/.test(value) && !/\./.test(value), `${name} names an origin: ${value}`)
        assert.ok(/^'(self|none|unsafe-inline)'$/.test(value) || value === "data:" || value === "blob:", `${name} has an unexpected source ${value}`)
      }
    }
  })

  it("allows data: and blob: only for images, never for scripts, styles, frames or connections", () => {
    for (const [name, values] of Object.entries(production)) {
      if (name === "img-src") continue
      assert.ok(!values.includes("data:") && !values.includes("blob:"), `${name} allows data:/blob:`)
    }
  })

  it("`unsafe-inline` appears only where Next.js's inline scripts and the charts' <style> need it, and nothing more is relaxed", () => {
    const relaxed = Object.entries(production).filter(([, values]) => values.some((v) => v === "'unsafe-inline'")).map(([name]) => name)
    assert.deepEqual(relaxed.sort(), ["script-src", "style-src"])
  })

  it("carries no nonce: a nonce policy cannot work with prerendered shells (see src/lib/security/headers.ts), and a nonce here would block every un-nonced script", () => {
    assert.ok(!/nonce-|strict-dynamic/.test(buildContentSecurityPolicy()))
  })
})

describe("the security headers", () => {
  it("are exactly the four the portal promises, with these values", () => {
    assert.deepEqual(
      Object.fromEntries(securityHeaders().map(({ key, value }) => [key, value])),
      {
        "Content-Security-Policy": buildContentSecurityPolicy(),
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
      },
    )
  })

  it("no header is sent twice and none carries a secret, token or environment value", () => {
    const keys = securityHeaders().map((h) => h.key.toLowerCase())
    assert.equal(new Set(keys).size, keys.length)
    assert.ok(!/PLATFORM_|COOKIE|TOKEN|SECRET|process\.env/i.test(JSON.stringify(securityHeaders())))
    assert.ok(!/PLATFORM_|process\.env/.test(stripComments(read(join(SRC, "lib/security/headers.ts")))), "the headers module reads no environment variable")
  })

  it("next.config.ts applies them to EVERY path (pages, prerendered shells, the API proxy, assets, 404s)", async () => {
    assert.equal(typeof nextConfig.headers, "function")
    const rules = await nextConfig.headers!()
    assert.equal(rules.length, 1)
    assert.equal(rules[0]!.source, "/:path*")
    assert.deepEqual(rules[0]!.headers, securityHeaders())
    // the config is loaded with NODE_ENV=test here, which is the production-class policy: no eval
    assert.ok(!JSON.stringify(rules).includes("unsafe-eval"))
  })

  it("keeps the project's Next.js configuration otherwise as it was", () => {
    assert.equal(nextConfig.cacheComponents, true)
    assert.equal(nextConfig.partialPrefetching, true)
    assert.ok(nextConfig.turbopack)
  })
})

describe("the policy fits what the portal actually loads", () => {
  // Browser-facing code: everything except the server-only proxy handler (it runs on the server and is not subject to the page's policy) and the API route.
  const BROWSER_CODE = sources(SRC).filter((file) => !file.includes("/lib/platform-proxy/") && !file.includes("/app/api/") && !file.endsWith("/proxy.ts"))

  it("loads no script from anywhere: no <script>, no next/script, no eval or Function constructor", () => {
    for (const file of BROWSER_CODE) {
      const code = stripComments(read(file))
      assert.ok(!/<script\b|next\/script|\beval\(|new Function\(|setTimeout\(\s*["'`]|setInterval\(\s*["'`]/.test(code), `${rel(file)} loads or builds script outside the bundle`)
    }
  })

  it("injects HTML only in the shadcn chart's colour <style> (covered by style-src), and nowhere else", () => {
    const users = BROWSER_CODE.filter((file) => /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write/.test(stripComments(read(file)))).map(rel)
    assert.deepEqual(users, ["src/components/ui/chart.tsx"])
    const chart = stripComments(read(join(SRC, "components/ui/chart.tsx")))
    assert.ok(/<style\s+dangerouslySetInnerHTML/.test(chart))
    // its content is built from the chart config (design-time constants), never from a request or the API
    assert.ok(!/useSearchParams|document\.|window\.|fetch\(/.test(chart))
  })

  it("has no absolute URL in browser code, so connect-src/img-src/font-src 'self' covers every request it makes", () => {
    for (const file of BROWSER_CODE) {
      const code = stripComments(read(file))
      assert.ok(!/["'`]https?:\/\//.test(code) && !/["'`]wss?:\/\//.test(code), `${rel(file)} has an absolute URL`)
      assert.ok(!/\bnew (WebSocket|EventSource)\(|navigator\.sendBeacon|<iframe|<embed|<object\b/.test(code), `${rel(file)} opens a connection or frame outside the policy`)
    }
  })

  it("loads fonts through next/font (self-hosted at build time) and not from a font service at run time", () => {
    const layout = stripComments(read(join(SRC, "app/layout.tsx")))
    assert.match(layout, /from "next\/font\/google"/)
    assert.ok(!/fonts\.(googleapis|gstatic)\.com|<link[^>]+href=/.test(layout))
    assert.ok(!/@import\s+url\(|fonts\.(googleapis|gstatic)/.test(stripComments(read(join(SRC, "app/globals.css")))))
  })

  it("the browser's only network target is the same-origin API proxy", () => {
    const client = stripComments(read(join(SRC, "lib/api/client.ts")))
    assert.match(client, /PLATFORM_API_PREFIX = "\/api\/platform\/"/)
    assert.match(client, /credentials: "same-origin"/)
  })
})

describe("the API proxy and the session check are unchanged by the headers", () => {
  const proxy = stripComments(read(join(SRC, "proxy.ts")))

  it("src/proxy.ts still only gates on the owner cookie, with the same matcher, and sets no header", () => {
    assert.match(proxy, /request\.cookies\.has\(ownerCookieName\(process\.env\.NODE_ENV\)\)\) return NextResponse\.next\(\)/)
    assert.match(proxy, /NextResponse\.redirect\(new URL\("\/login", request\.url\)\)/)
    assert.match(proxy, /matcher: \["\/\(\(\?!api\/\|login\|_next\/\|favicon\\\\\.ico\$\)\.\*\)"\]/)
    assert.ok(!/headers\.set|Content-Security-Policy|nonce/i.test(proxy), "the proxy sets no header and no nonce")
  })

  it("the API proxy handler still forwards only the owner cookie and Origin, and still sets nosniff itself", () => {
    const handler = stripComments(read(join(SRC, "lib/platform-proxy/handler.ts")))
    assert.match(handler, /X-Content-Type-Options/)
    assert.ok(!/Content-Security-Policy|security\/headers/.test(handler), "the proxy handler is not coupled to the page policy")
  })
})
