// A local stand-in for the backend's /api/platform/* used by the tests. It records every request it receives so tests can assert exactly what the proxy sent
// (and that a refused request never reached it). Nothing here talks to a real backend, a database or any network beyond 127.0.0.1.

import { createServer, type IncomingHttpHeaders, type Server } from "node:http"
import type { AddressInfo } from "node:net"

export interface Recorded {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: string
}

export interface Reply {
  status: number
  headers?: Record<string, string | string[]>
  body?: unknown
  raw?: string
}

export type Responder = (request: Recorded) => Reply

export interface MockBackend {
  origin: string
  requests: Recorded[]
  respond: (responder: Responder) => void
  close: () => Promise<void>
}

export const OWNER_TOKEN = "a".repeat(64)

export async function startMockBackend(initial?: Responder): Promise<MockBackend> {
  const requests: Recorded[] = []
  let responder: Responder = initial ?? (() => ({ status: 200, body: { success: true, message: "ok", data: null } }))

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => {
      const recorded: Recorded = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") }
      requests.push(recorded)
      const reply = responder(recorded)
      res.statusCode = reply.status
      for (const [name, value] of Object.entries(reply.headers ?? {})) res.setHeader(name, value)
      if (reply.raw !== undefined) {
        res.end(reply.raw)
        return
      }
      if (reply.body !== undefined) res.setHeader("Content-Type", "application/json; charset=utf-8")
      res.end(reply.body === undefined ? undefined : JSON.stringify(reply.body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo

  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    respond: (next) => {
      responder = next
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** A backend that behaves like the real owner auth endpoints for the cookie name `cookie`. */
export function ownerAuthResponder(cookie: string, adminOrigin: string): Responder {
  return (request) => {
    const url = request.url
    const sentCookie = String(request.headers.cookie ?? "")
    const signedIn = sentCookie.split(";").some((part) => part.trim() === `${cookie}=${OWNER_TOKEN}`)

    if (request.method === "POST" && url === "/api/platform/auth/login") {
      if (request.headers.origin !== adminOrigin) return { status: 403, body: { success: false, message: "Request origin is not allowed" } }
      const { email, password } = JSON.parse(request.body || "{}") as { email?: string; password?: string }
      if (email !== "owner@example.com" || password !== "Correct-Horse-1") return { status: 401, body: { success: false, message: "Invalid email or password" } }
      return {
        status: 200,
        headers: { "Set-Cookie": `${cookie}=${OWNER_TOKEN}; Max-Age=28800; Path=/; HttpOnly; Secure; SameSite=Strict` },
        body: { success: true, message: "Login successful", data: { id: "11111111-1111-4111-8111-111111111111", email: "owner@example.com", name: "Test Owner", lastLoginAt: null } },
      }
    }
    if (url === "/api/platform/auth/me" && request.method === "GET") {
      return signedIn
        ? { status: 200, body: { success: true, message: "Owner retrieved successfully", data: { id: "11111111-1111-4111-8111-111111111111", email: "owner@example.com", name: "Test Owner", mustChangePassword: false } } }
        : { status: 401, body: { success: false, message: "Authentication required" } }
    }
    if (url === "/api/platform/auth/logout" && request.method === "POST") {
      if (request.headers.origin !== adminOrigin) return { status: 403, body: { success: false, message: "Request origin is not allowed" } }
      if (!signedIn) return { status: 401, body: { success: false, message: "Authentication required" } }
      return {
        status: 200,
        headers: { "Set-Cookie": `${cookie}=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Strict` },
        body: { success: true, message: "Logout successful", data: null },
      }
    }
    return { status: 404, body: { success: false, message: "Route not found" } }
  }
}
