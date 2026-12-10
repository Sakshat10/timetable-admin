import assert from "node:assert/strict"
import { after, before, beforeEach, describe, it } from "node:test"
import { ApiError } from "../src/lib/api/client.ts"
import { createHealthApi } from "../src/lib/api/health.ts"
import { formatLatency, formatUptime, healthLabel, healthTone, overallExplanation } from "../src/lib/health/labels.ts"
import { browserFetch, clientFor } from "./helpers/browser.ts"
import { OWNER_TOKEN, startMockBackend, type MockBackend } from "./helpers/mock-backend.ts"
import { healthyHealth, opsResponder, type MockHealth } from "./helpers/ops-backend.ts"

const PORTAL = "http://localhost:3001"
let backend: MockBackend
let health: MockHealth
let failWith: { health?: number }

before(async () => {
  backend = await startMockBackend()
})
after(async () => {
  await backend.close()
})
const serve = () => backend.respond(opsResponder({ cookie: "owner_session", adminOrigin: PORTAL, schools: [], audit: [], health, sessions: new Map(), failWith }))
beforeEach(() => {
  health = healthyHealth()
  failWith = {}
  serve()
})

const api = (token: string | null = OWNER_TOKEN) => createHealthApi(clientFor(backend, token))
const rejection = async (promise: Promise<unknown>): Promise<ApiError> => {
  const error = await promise.then(() => undefined, (e: unknown) => e)
  assert.ok(error instanceof ApiError, "expected an ApiError")
  return error
}

describe("system health states", () => {
  it("healthy: overall and every component", async () => {
    const data = await api().get()
    assert.equal(data.status, "healthy")
    assert.deepEqual([data.components.backend.status, data.components.database.status, data.components.solver.status], ["healthy", "healthy", "healthy"])
    assert.equal(data.components.backend.uptimeSeconds, 93_784)
    assert.equal(data.components.database.latencyMs, 12)
    assert.equal(data.components.solver.latencyMs, undefined, "no latency is invented for the solver")
  })

  it("degraded: a failing solver is shown on its own, the rest stay healthy", async () => {
    health.status = "degraded"
    health.components.solver = { status: "degraded", detail: "The solver installation is missing" }
    const data = await api().get()
    assert.equal(data.status, "degraded")
    assert.equal(healthTone(data.components.solver.status), "degraded")
    assert.equal(healthTone(data.components.database.status), "healthy")
  })

  it("unavailable: the database down", async () => {
    health.status = "unavailable"
    health.components.database = { status: "unavailable", detail: "The database does not answer" }
    const data = await api().get()
    assert.equal(data.status, "unavailable")
    assert.equal(data.components.database.latencyMs, undefined)
  })

  it("no frontend, queue, host, version or uptime-percentage field is in the typed result", async () => {
    const text = JSON.stringify(await api().get())
    for (const word of ["frontend", "queue", "cpu", "memory", "version", "percent", "sla"]) assert.ok(!new RegExp(`"${word}`, "i").test(text), word)
  })

  it("the response is not cacheable", async () => {
    const response = await browserFetch(backend)("/api/platform/health")
    assert.match(response.headers.get("cache-control") ?? "", /no-store/)
  })
})

describe("API errors are distinct from an 'unavailable' status", () => {
  it("a 503 from the endpoint is a server error with no health data", async () => {
    failWith.health = 503
    serve()
    const error = await rejection(api().get())
    assert.equal(error.kind, "server")
  })
  it("401 without a session and with a revoked token", async () => {
    assert.equal((await rejection(api(null).get())).kind, "unauthorized")
    let fired = 0
    const revoked = createHealthApi(clientFor(backend, "revoked", { onUnauthorized: () => void fired++ }))
    assert.equal((await rejection(revoked.get())).kind, "unauthorized")
    assert.equal(fired, 1)
  })
  it("a malformed body is an unexpected response", async () => {
    backend.respond(() => ({ status: 200, body: { success: true, message: "ok", data: { status: "healthy" } } }))
    assert.equal((await rejection(api().get())).kind, "unexpected")
  })
  it("an unreachable backend is reported by the proxy as a server error (502), never as data", async () => {
    const dead = await startMockBackend()
    const client = clientFor(dead)
    await dead.close()
    assert.equal((await rejection(createHealthApi(client).get())).kind, "server")
  })
})

describe("health labels", () => {
  it("known statuses", () => {
    assert.deepEqual(["healthy", "degraded", "unavailable"].map(healthLabel), ["Healthy", "Degraded", "Unavailable"])
    assert.deepEqual(["healthy", "degraded", "unavailable"].map(healthTone), ["healthy", "degraded", "unavailable"])
  })
  it("an unknown status is shown as sent and never presented as healthy", () => {
    assert.equal(healthTone("maintenance"), "unknown")
    assert.equal(healthLabel("maintenance"), "Maintenance")
    assert.equal(healthLabel(" "), "Unknown")
    assert.match(overallExplanation("maintenance"), /does not recognise|not recognise/)
  })
  it("explanations match what the status means", () => {
    assert.match(overallExplanation("unavailable"), /database/)
    assert.match(overallExplanation("degraded"), /at least one check/)
  })
  it("uptime and latency formatting", () => {
    assert.equal(formatUptime(45), "45s")
    assert.equal(formatUptime(125), "2m")
    assert.equal(formatUptime(3 * 3600 + 5 * 60), "3h 5m")
    assert.equal(formatUptime(93_784), "1d 2h")
    assert.equal(formatUptime(-1), "—")
    assert.equal(formatLatency(12.4), "12 ms")
    assert.equal(formatLatency(undefined), "—")
  })
})
