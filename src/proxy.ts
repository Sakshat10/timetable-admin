import { NextResponse, type NextRequest } from "next/server"
import { ownerCookieName } from "@/lib/platform-proxy/owner-cookie"

// Next.js 16 "proxy" (the former middleware). This is an OPTIMISTIC check only: a request with no owner cookie is sent to /login before anything renders, with a
// real redirect. A cookie being present proves nothing; the dashboard layout asks the backend (GET /api/platform/auth/me) and is the actual gate, and the backend
// authorises every API call itself.
//
// Security headers (including the Content-Security-Policy) are NOT set here: they are static and live in next.config.ts. A per-request CSP nonce cannot work in this
// app, because Cache Components prerenders every page's shell at build time, before any request (and so any nonce) exists. See src/lib/security/headers.ts.
export function proxy(request: NextRequest) {
  if (request.cookies.has(ownerCookieName(process.env.NODE_ENV))) return NextResponse.next()
  return NextResponse.redirect(new URL("/login", request.url))
}

export const config = {
  // Everything except the API proxy, the login page and Next's own assets.
  matcher: ["/((?!api/|login|_next/|favicon\\.ico$).*)"],
}
