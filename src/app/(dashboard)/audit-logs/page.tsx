import type { Metadata } from "next"
import { Suspense } from "react"
import { OwnerGate } from "@/components/auth/owner-gate"
import { AuditBrowser } from "@/components/audit/audit-browser"
import { SectionCard } from "@/components/dashboard/section-card"
import { PageHeader } from "@/components/layout/page-header"
import { Skeleton } from "@/components/ui/skeleton"

export const metadata: Metadata = { title: "Audit Logs" }

// Filters live in the URL, so the browser component reads useSearchParams and must sit inside <Suspense>. Nothing is fetched on the server: events load in the browser
// through the same-origin proxy, behind OwnerGate.
export default function AuditLogsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" aria-label="Loading audit events" />}>
      <OwnerGate>
        <PageHeader title="Audit Logs" description="A record of the actions taken on schools, subscriptions and administrators, newest first." />
        <SectionCard title="Audit events" description="Search, filter by event, actor, target, school or date">
          <AuditBrowser />
        </SectionCard>
      </OwnerGate>
    </Suspense>
  )
}
