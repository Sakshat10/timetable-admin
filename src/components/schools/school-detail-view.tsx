"use client"

import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { SearchX } from "lucide-react"
import { EmptyState } from "@/components/dashboard/empty-state"
import { PageHeader } from "@/components/layout/page-header"
import { SchoolDetailActions } from "@/components/schools/school-detail-actions"
import { SchoolAdministratorsSection } from "@/components/schools/school-admins-section"
import { SchoolAuditSection, SchoolOverviewSection } from "@/components/schools/school-detail-sections"
import { SchoolRegistrationSection } from "@/components/schools/school-registration-section"
import { SchoolSubscriptionSection } from "@/components/schools/school-subscription-section"
import { ErrorPanel } from "@/components/shared/error-panel"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { schoolsApi } from "@/lib/api/schools"
import { describeApiError } from "@/lib/schools/labels"
import { OWNER_DATA_GC_MS, OWNER_DATA_STALE_MS, schoolKeys, shouldRetryOwnerQuery } from "@/lib/schools/query"

function DetailSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Loading school">
      <div className="space-y-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Skeleton className="h-56 rounded-xl" />
        <Skeleton className="h-56 rounded-xl" />
        <Skeleton className="h-48 rounded-xl lg:col-span-2" />
      </div>
    </div>
  )
}

/**
 * One school from GET /api/platform/schools/:id (the school, its subscription and access, and its recent audit events), its registration invitation status from
 * GET .../registration-invitation, plus its administrators from GET .../admins
 * (loaded by the Administrators section, which also loads one administrator's details on request). `schoolId` is already known to be a UUID.
 */
export function SchoolDetailView({ schoolId }: { schoolId: string }) {
  const query = useQuery({
    queryKey: schoolKeys.detail(schoolId),
    queryFn: ({ signal }) => schoolsApi.get(schoolId, signal),
    staleTime: OWNER_DATA_STALE_MS,
    gcTime: OWNER_DATA_GC_MS,
    retry: shouldRetryOwnerQuery,
  })

  if (query.isPending) return <DetailSkeleton />

  if (query.isError) {
    const notFound = query.error instanceof Error && (query.error as { kind?: string }).kind === "not-found"
    if (notFound) {
      return (
        <div className="flex flex-col items-center gap-4 py-16">
          <EmptyState icon={SearchX} title="School not found" description="No school has that UUID. It may have been mistyped." />
          <Button asChild variant="outline">
            <Link href="/schools">Back to schools</Link>
          </Button>
        </div>
      )
    }
    return <ErrorPanel error={describeApiError(query.error, "load this school")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
  }

  const school = query.data
  return (
    <div className="space-y-6">
      <PageHeader title={school.name} description={`Short code ${school.code}`} actions={<SchoolDetailActions school={school} />} />
      {school.status === "SUSPENDED" ? (
        <p role="status" className="rounded-lg border bg-muted/50 p-3 text-sm">
          <span className="font-medium">This school is suspended.</span> Its administrators cannot sign in and open sessions are refused. No data has been deleted, and reactivating restores the school account.
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SchoolOverviewSection school={school} />
        <SchoolSubscriptionSection school={school} />
        <div className="lg:col-span-2">
          <SchoolRegistrationSection school={school} />
        </div>
        <div className="lg:col-span-2">
          <SchoolAdministratorsSection school={school} />
        </div>
        <div className="lg:col-span-2">
          <SchoolAuditSection schoolId={school.id} events={school.recentAuditEvents} />
        </div>
      </div>
    </div>
  )
}
