import { redirect } from "next/navigation"
import { ServerCrash } from "lucide-react"
import { AppHeader } from "@/components/layout/app-header"
import { AppSidebar } from "@/components/layout/app-sidebar"
import { Button } from "@/components/ui/button"
import { gateOutcome } from "@/lib/auth/gate"
import { getOwnerSession } from "@/lib/auth/session"

/** The dashboard frame for a signed-in owner. Anything other than a valid session never renders `children`. */
export async function AuthenticatedShell({ children }: { children: React.ReactNode }) {
  const session = await getOwnerSession()

  // No cookie, or the backend rejected it (expired after 8 hours, revoked, signed out elsewhere, inactive owner).
  if (session.status === "unauthenticated") redirect("/login")

  // A valid session whose owner still holds a temporary password: no dashboard page (and no shell around one) until it is changed.
  if (gateOutcome(session) === "change-password") redirect("/change-password")

  // The backend could not answer. That is not "signed out": do not bounce the owner through /login, and do not show the dashboard either.
  if (session.status === "unavailable") {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <div className="max-w-md space-y-4 text-center" role="alert">
          <ServerCrash className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-lg font-semibold">The platform API is not reachable</h1>
          <p className="text-sm text-muted-foreground">Your session could not be checked right now. Nothing has been changed. Try again in a moment.</p>
          <Button asChild>
            <a href="">Try again</a>
          </Button>
        </div>
      </main>
    )
  }

  return (
    <div className="min-h-screen">
      <AppSidebar />
      <div className="flex min-h-screen flex-col lg:pl-64">
        <AppHeader owner={session.owner} />
        <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  )
}
