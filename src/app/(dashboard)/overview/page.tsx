import type { Metadata } from "next"
import { Suspense } from "react"
import { OwnerGate } from "@/components/auth/owner-gate"
import { PageHeader } from "@/components/layout/page-header"
import { OverviewView } from "@/components/overview/overview-view"
import { Skeleton } from "@/components/ui/skeleton"

export const metadata: Metadata = { title: "Overview" }

// Nothing is fetched on the server: the figures load in the browser through the same-origin proxy, behind OwnerGate, so no school data is in the HTML or the streamed payload.
export default function OverviewPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" aria-label="Loading overview" />}>
      <OwnerGate>
        <PageHeader title="Overview" description="A snapshot of the platform: schools, subscriptions and system health." />
        <OverviewView />
      </OwnerGate>
    </Suspense>
  )
}
