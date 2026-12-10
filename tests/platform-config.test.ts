import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { resolveClientIp } from "../src/lib/platform-proxy/client-ip.ts"
import { loadProxyConfig } from "../src/lib/platform-proxy/config.ts"
import { isSetCookieFor, ownerCookieName, readCookie } from "../src/lib/platform-proxy/owner-cookie.ts"

const dev = { NODE_ENV: "development", PLATFORM_API_URL: "http://localhost:4000", PLATFORM_ADMIN_URL: "http://localhost:3001" }
const problemsOf = (env: Record<string, string | undefined>): string[] => {
  const result = loadProxyConfig(env)
  return result.ok ? [] : result.problems
}

describe("proxy configuration", () => {
  it("accepts the documented local development values and normalises them", () => {
    const result = loadProxyConfig({ ...dev, PLATFORM_API_URL: " http://localhost:4000/ " })
    assert.ok(result.ok)
    assert.equal(result.config.upstreamOrigin, "http://localhost:4000")
    assert.equal(result.config.portalOrigin, "http://localhost:3001")
    assert.equal(result.config.clientIp, null)
  })

  it("has no defaults: each variable missing is a problem, in every environment", () => {
    for (const NODE_ENV of ["development", "test", "production", undefined]) {
      assert.ok(problemsOf({ NODE_ENV, PLATFORM_ADMIN_URL: dev.PLATFORM_ADMIN_URL }).some((p) => p.includes("PLATFORM_API_URL")))
      assert.ok(problemsOf({ NODE_ENV, PLATFORM_API_URL: dev.PLATFORM_API_URL }).some((p) => p.includes("PLATFORM_ADMIN_URL")))
    }
  })

  for (const bad of ["", "   ", "not a url", "ftp://host", "javascript:alert(1)", "http://u:p@host", "http://host/path", "http://host/?q=1", "http://host/#x", "http://*.host", "//host"]) {
    it(`rejects PLATFORM_API_URL=${JSON.stringify(bad)}`, () => {
      assert.ok(problemsOf({ ...dev, PLATFORM_API_URL: bad }).length > 0)
      assert.ok(problemsOf({ ...dev, PLATFORM_ADMIN_URL: bad }).length > 0)
    })
  }

  it("requires https outside local development, except for loopback hosts", () => {
    const prod = { NODE_ENV: "production" }
    assert.ok(problemsOf({ ...prod, PLATFORM_API_URL: "http://api.example.com", PLATFORM_ADMIN_URL: "https://admin.example.com" }).length > 0)
    assert.ok(problemsOf({ ...prod, PLATFORM_API_URL: "https://api.example.com", PLATFORM_ADMIN_URL: "http://admin.example.com" }).length > 0)
    assert.deepEqual(problemsOf({ ...prod, PLATFORM_API_URL: "https://api.example.com", PLATFORM_ADMIN_URL: "https://admin.example.com" }), [])
    assert.deepEqual(problemsOf({ ...prod, PLATFORM_API_URL: "http://127.0.0.1:4000", PLATFORM_ADMIN_URL: "http://localhost:3001" }), [])
  })

  it("an unset NODE_ENV is treated as production (the backend does the same)", () => {
    assert.ok(problemsOf({ PLATFORM_API_URL: "http://api.example.com", PLATFORM_ADMIN_URL: "https://admin.example.com" }).length > 0)
  })

  it("problems name variables but never echo a value", () => {
    const text = problemsOf({ ...dev, PLATFORM_API_URL: "http://user:hunter2@host" }).join(" ")
    assert.ok(!text.includes("hunter2"))
  })
})

describe("owner cookie helpers", () => {
  const token = "ab".repeat(32)
  it("names the cookie like the backend", () => {
    assert.equal(ownerCookieName("production"), "__Host-owner_session")
    assert.equal(ownerCookieName(undefined), "__Host-owner_session")
    assert.equal(ownerCookieName("staging"), "__Host-owner_session")
    assert.equal(ownerCookieName("development"), "owner_session")
    assert.equal(ownerCookieName("test"), "owner_session")
  })
  it("reads exactly the named cookie", () => {
    assert.equal(readCookie(`a=1; owner_session=${token}; b=2`, "owner_session"), token)
    assert.equal(readCookie(`xowner_session=${token}`, "owner_session"), null)
    assert.equal(readCookie(`owner_session_x=${token}`, "owner_session"), null)
    assert.equal(readCookie(null, "owner_session"), null)
    assert.equal(readCookie("owner_session=", "owner_session"), null)
    assert.equal(readCookie(`owner_session=${token};x`, "owner_session"), token)
  })
  it("matches Set-Cookie lines by exact cookie name", () => {
    assert.equal(isSetCookieFor("owner_session=abc; Path=/", "owner_session"), true)
    assert.equal(isSetCookieFor("owner_session_x=abc", "owner_session"), false)
    assert.equal(isSetCookieFor("__Host-owner_session=abc", "owner_session"), false)
  })
})

describe("client address resolution", () => {
  const headers = (entries: Record<string, string>) => new Headers(entries)
  it("is off by default", () => {
    const result = loadProxyConfig(dev)
    assert.ok(result.ok)
    assert.equal(resolveClientIp(headers({ "x-forwarded-for": "1.2.3.4", "x-real-ip": "1.2.3.4" }), result.config.clientIp), null)
  })
  it("validates configuration", () => {
    assert.ok(problemsOf({ ...dev, PLATFORM_TRUSTED_PROXY_HOPS: "1" }).length > 0)
    assert.ok(problemsOf({ ...dev, PLATFORM_CLIENT_IP_HEADER: "x-real-ip", PLATFORM_TRUSTED_PROXY_HOPS: "1" }).length > 0)
    assert.ok(problemsOf({ ...dev, PLATFORM_CLIENT_IP_HEADER: "x-forwarded-for" }).length > 0)
    assert.ok(problemsOf({ ...dev, PLATFORM_CLIENT_IP_HEADER: "x-forwarded-for", PLATFORM_TRUSTED_PROXY_HOPS: "0" }).length > 0)
    assert.ok(problemsOf({ ...dev, PLATFORM_CLIENT_IP_HEADER: "x-forwarded-for", PLATFORM_TRUSTED_PROXY_HOPS: "99" }).length > 0)
    assert.ok(problemsOf({ ...dev, PLATFORM_CLIENT_IP_HEADER: "cookie" }).length > 0)
    assert.deepEqual(problemsOf({ ...dev, PLATFORM_CLIENT_IP_HEADER: "CF-Connecting-IP" }), [])
  })
  it("accepts only syntactically valid addresses (IPv4 and IPv6)", () => {
    const result = loadProxyConfig({ ...dev, PLATFORM_CLIENT_IP_HEADER: "x-real-ip" })
    assert.ok(result.ok)
    const cfg = result.config.clientIp
    assert.equal(resolveClientIp(headers({ "x-real-ip": "203.0.113.7" }), cfg), "203.0.113.7")
    assert.equal(resolveClientIp(headers({ "x-real-ip": "2001:db8::1" }), cfg), "2001:db8::1")
    for (const bad of ["", "unknown", "1.2.3", "1.2.3.4, 5.6.7.8", "999.1.1.1", "<script>"]) {
      assert.equal(resolveClientIp(headers({ "x-real-ip": bad }), cfg), null, bad)
    }
    assert.equal(resolveClientIp(headers({}), cfg), null)
  })
})
