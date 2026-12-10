import "server-only"
import { cache } from "react"
import { cookies } from "next/headers"
import { ownerCookieName } from "@/lib/platform-proxy/owner-cookie"
import { fetchOwnerSession, type OwnerSession } from "@/lib/platform-proxy/session"

/**
 * The current owner, decided by the backend from the incoming owner cookie. Call it from a Server Component inside a <Suspense> boundary (it reads `cookies()`,
 * which is request-time data under Cache Components). `React.cache` only de-duplicates calls within ONE render pass of ONE request; nothing is kept between
 * requests, and the backend call is `no-store`, so a session is never shared between users.
 */
export const getOwnerSession = cache(async (): Promise<OwnerSession> => {
  const token = (await cookies()).get(ownerCookieName(process.env.NODE_ENV))?.value ?? null
  return fetchOwnerSession(token, { env: process.env })
})
