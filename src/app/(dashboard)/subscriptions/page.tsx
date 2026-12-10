import type { Metadata } from "next"
import { Suspense } from "react"
import { OwnerGate } from "@/components/auth/owner-gate"
import { SectionCard } from "@/components/dashboard/section-card"
import { PageHeader } from "@/components/layout/page-header"
import { SubscriptionsBrowser } from "@/components/subscriptions/subscriptions-browser"
import { Skeleton } from "@/components/ui/skeleton"

export const metadata: Metadata = { title: "Subscriptions" }

// No subscription data is fetched on the server: it loads in the browser through the same-origin proxy, behind OwnerGate.
export default function SubscriptionsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" aria-label="Loading subscriptions" />}>
      <OwnerGate>
        <PageHeader title="Subscriptions" description="The plan and access period of every school. The platform records no prices, invoices or payments." />
        <SectionCard title="School subscriptions" description="Search and filter; newest schools first">
          <SubscriptionsBrowser />
        </SectionCard>
      </OwnerGate>
    </Suspense>
  )
}
