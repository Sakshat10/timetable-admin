import type { Metadata } from "next"
import { Suspense } from "react"
import { OwnerGate } from "@/components/auth/owner-gate"
import { HealthView } from "@/components/health/health-view"
import { PageHeader } from "@/components/layout/page-header"
import { Skeleton } from "@/components/ui/skeleton"

export const metadata: Metadata = { title: "System Health" }

export default function SystemHealthPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" aria-label="Loading system health" />}>
      <OwnerGate>
        <PageHeader title="System Health" description="Whether the platform API, its database and the timetable solver are working right now." />
        <HealthView />
      </OwnerGate>
    </Suspense>
  )
}
