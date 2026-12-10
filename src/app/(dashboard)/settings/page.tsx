import type { Metadata } from "next"
import { Suspense } from "react"
import { ChangePasswordForm } from "@/components/auth/change-password-form"
import { OwnerGate } from "@/components/auth/owner-gate"
import { SectionCard } from "@/components/dashboard/section-card"
import { PageHeader } from "@/components/layout/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { getOwnerSession } from "@/lib/auth/session"

export const metadata: Metadata = { title: "Settings" }

// What the platform API cannot do for an owner today. Listed in words, not as disabled controls: there is nothing here to save.
const UNAVAILABLE = [
  ["Two-factor authentication", "The platform API does not support it."],
  ["Preferences and email alerts", "The platform API stores no owner preferences and sends no alerts."],
] as const

async function OwnerProfile() {
  const session = await getOwnerSession()
  if (session.status !== "authenticated") return null
  return (
    <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <dt className="text-xs font-medium text-muted-foreground">Name</dt>
        <dd className="mt-0.5 text-sm">{session.owner.name}</dd>
      </div>
      <div>
        <dt className="text-xs font-medium text-muted-foreground">Email</dt>
        <dd className="mt-0.5 text-sm break-all">{session.owner.email}</dd>
      </div>
    </dl>
  )
}

// The profile is the signed-in owner's own record, read on the server only after the backend confirmed the session (OwnerGate).
export default function SettingsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 max-w-3xl rounded-xl" aria-label="Loading settings" />}>
      <OwnerGate>
        <PageHeader title="Settings" description="Your owner profile and password." />
        <div className="grid max-w-3xl gap-4">
          <SectionCard title="Owner profile" description="The account you are signed in with">
            <Suspense fallback={<Skeleton className="h-12 w-full" />}>
              <OwnerProfile />
            </Suspense>
          </SectionCard>
          <SectionCard title="Password" description="Change the password you sign in with">
            <ChangePasswordForm forced={false} />
          </SectionCard>
          <SectionCard title="Not available" description="These are not offered because the platform API does not support them">
            <ul className="divide-y text-sm">
              {UNAVAILABLE.map(([title, reason]) => (
                <li key={title} className="py-2 first:pt-0 last:pb-0">
                  <p className="font-medium">{title}</p>
                  <p className="text-muted-foreground">{reason}</p>
                </li>
              ))}
            </ul>
          </SectionCard>
        </div>
      </OwnerGate>
    </Suspense>
  )
}
