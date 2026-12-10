import type { Metadata } from "next"
import { Suspense } from "react"
import { AnalyticsView } from "@/components/analytics/analytics-view"
import { OwnerGate } from "@/components/auth/owner-gate"
import { PageHeader } from "@/components/layout/page-header"
import { Skeleton } from "@/components/ui/skeleton"

export const metadata: Metadata = { title: "Analytics" }

// No analytics are fetched on the server: they load in the browser through the same-origin proxy, behind OwnerGate.
export default function AnalyticsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" aria-label="Loading analytics" />}>
      <OwnerGate>
        <PageHeader title="Analytics" description="School and subscription counts from the platform's own records. The platform does not record revenue or usage, so none is shown." />
        <AnalyticsView />
      </OwnerGate>
    </Suspense>
  )
}
