import type { Metadata } from "next"
import { Suspense } from "react"
import { redirect } from "next/navigation"
import { CalendarClock, ServerCrash } from "lucide-react"
import { ChangePasswordForm } from "@/components/auth/change-password-form"
import { SignOutButton } from "@/components/auth/sign-out-button"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { gateOutcome } from "@/lib/auth/gate"
import { getOwnerSession } from "@/lib/auth/session"

export const metadata: Metadata = { title: "Change password" }

// The screen an owner with a TEMPORARY password (set by the operator recovery CLI) is sent to. The backend refuses every owner route but /me, change-password and
// logout for such a session, so this is the only place they can go. Like every owner page, what it shows is decided by asking the BACKEND who the owner is.
async function ChangePasswordContent() {
  const session = await getOwnerSession()
  const outcome = gateOutcome(session)
  if (outcome === "login") redirect("/login")
  // No restriction pending: there is nothing forced to do here. The voluntary change lives in Settings.
  if (outcome === "render") redirect("/settings")

  if (outcome === "hold") {
    return (
      <div className="space-y-4 text-center" role="alert">
        <ServerCrash className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-lg font-semibold">The platform API is not reachable</h1>
        <p className="text-sm text-muted-foreground">Your session could not be checked right now. Nothing has been changed. Try again in a moment.</p>
        <Button asChild>
          <a href="">Try again</a>
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Set a new password</h1>
        <p className="text-sm text-muted-foreground">
          Signed in as <span className="font-medium break-all text-foreground">{session.status === "authenticated" ? session.owner.email : ""}</span>
        </p>
      </div>
      <ChangePasswordForm forced />
      <div className="flex items-center justify-between border-t pt-4">
        <p className="text-xs text-muted-foreground">Not you, or not ready? Sign out and come back later.</p>
        <SignOutButton />
      </div>
    </div>
  )
}

export default function ChangePasswordPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6 sm:p-10">
      <div className="w-full max-w-md space-y-8">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <CalendarClock className="size-4.5" aria-hidden="true" />
          </span>
          <span className="text-base font-semibold tracking-tight">Timetable Maker</span>
        </div>
        <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" aria-label="Checking your session" />}>
          <ChangePasswordContent />
        </Suspense>
      </div>
    </main>
  )
}
