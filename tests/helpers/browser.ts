// The chain a browser uses, with only the browser-to-portal network hop replaced: API client -> same-origin proxy handler -> (mock) backend. Every request goes
// through the proxy's real path, origin and cookie rules.

import { createApiClient } from "../../src/lib/api/client.ts"
import { handlePlatformProxy } from "../../src/lib/platform-proxy/handler.ts"
import { OWNER_TOKEN, type MockBackend } from "./mock-backend.ts"

export const PORTAL = "http://localhost:3001"

export const proxyEnv = (backend: MockBackend): Record<string, string | undefined> => ({ NODE_ENV: "test", PLATFORM_API_URL: backend.origin, PLATFORM_ADMIN_URL: PORTAL })

/** What the browser does: a relative same-origin URL, the cookie attached, Origin on state-changing requests. `seen` collects the relative paths requested. */
export function browserFetch(backend: MockBackend, token: string | null = OWNER_TOKEN, seen?: string[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    seen?.push(path)
    const url = new URL(path, PORTAL)
    const headers = new Headers(init?.headers)
    if (init?.method && init.method !== "GET") headers.set("Origin", PORTAL)
    if (token !== null) headers.set("Cookie", `owner_session=${token}`)
    const segments = url.pathname.slice("/api/platform/".length).split("/")
    return handlePlatformProxy(new Request(url, { method: init?.method ?? "GET", headers, body: init?.body ?? undefined }), segments, { env: proxyEnv(backend) })
  }) as typeof fetch
}

export const clientFor = (backend: MockBackend, token: string | null = OWNER_TOKEN, hooks: { seen?: string[]; onUnauthorized?: () => void; onPasswordChangeRequired?: () => void } = {}) =>
  createApiClient({
    fetchImpl: browserFetch(backend, token, hooks.seen),
    ...(hooks.onUnauthorized ? { onUnauthorized: hooks.onUnauthorized } : {}),
    ...(hooks.onPasswordChangeRequired ? { onPasswordChangeRequired: hooks.onPasswordChangeRequired } : {}),
  })
