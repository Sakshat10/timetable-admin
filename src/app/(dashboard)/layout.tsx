import { Suspense } from "react"
import { AuthenticatedShell } from "@/components/auth/authenticated-shell"

// Access control: every dashboard page renders inside <AuthenticatedShell>, which asks the BACKEND who the owner is (from the HttpOnly owner cookie, on the
// server) and redirects to /login when there is no valid session. It sits behind <Suspense> because reading the cookie is request-time data under Cache Components.
// src/proxy.ts additionally redirects cookie-less requests before anything renders, but only this check (and the backend on every API call) is authoritative.
export default function DashboardLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<div className="min-h-screen" role="status" aria-busy="true" aria-label="Checking your session" />}>
      <AuthenticatedShell>{children}</AuthenticatedShell>
    </Suspense>
  )
}
