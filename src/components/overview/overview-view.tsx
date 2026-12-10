"use client"

import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { Building2, CalendarClock, CheckCircle2, CreditCard, PauseCircle, School, XCircle } from "lucide-react"
import { EffectiveCountsNote, SubscriptionDistribution } from "@/components/analytics/subscription-counts"
import { BarTrendChart } from "@/components/charts/bar-trend-chart"
import { EmptyState } from "@/components/dashboard/empty-state"
import { SectionCard } from "@/components/dashboard/section-card"
import { StatCard } from "@/components/dashboard/stat-card"
import { HealthBadge } from "@/components/health/health-view"
import { AccessBadge, SchoolAccountBadge, SubscriptionBadge } from "@/components/schools/school-badges"
import { ErrorPanel } from "@/components/shared/error-panel"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useAnalytics } from "@/hooks/use-analytics"
import { useHealth } from "@/hooks/use-health"
import { ANALYTICS_MONTHS_DEFAULT } from "@/lib/api/analytics"
import { schoolsApi } from "@/lib/api/schools"
import { isEmptyPlatform, overviewMetrics, schoolsCreatedData, schoolsCreatedInRange } from "@/lib/analytics/summary"
import { overallExplanation } from "@/lib/health/labels"
import { describeApiError } from "@/lib/schools/labels"
import { OWNER_QUERY_OPTIONS, schoolKeys } from "@/lib/schools/query"
import { formatDate, formatDateTime, formatNumber } from "@/lib/utils/format"

const RECENT_COUNT = 5
const recentParams = { limit: RECENT_COUNT, offset: 0 } as const

function HealthCard() {
  // Same query key as the System Health page: one request, one cache entry.
  const query = useHealth()
  return (
    <SectionCard title="System health" description="The platform API, database and solver" action={<Button asChild variant="outline" size="sm"><Link href="/system-health">Details</Link></Button>}>
      {query.isPending ? (
        <Skeleton className="h-10 w-full" role="status" aria-busy="true" aria-label="Checking system health" />
      ) : query.isError ? (
        <ErrorPanel error={describeApiError(query.error, "check system health")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <HealthBadge status={query.data.status} />
            <span className="text-xs text-muted-foreground">
              Checked <time dateTime={query.data.checkedAt}>{formatDateTime(query.data.checkedAt)}</time>
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{overallExplanation(query.data.status)}</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {(["backend", "database", "solver"] as const).map((key) => (
              <li key={key} className="flex items-center gap-1.5">
                {query.data.components[key].status === "healthy" ? <CheckCircle2 className="size-4 text-success-foreground" aria-hidden="true" /> : <XCircle className="size-4 text-destructive" aria-hidden="true" />}
                <span className="capitalize">{key === "backend" ? "API" : key}</span>
                <span className="text-muted-foreground">{query.data.components[key].status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SectionCard>
  )
}

function RecentSchools() {
  const query = useQuery({ queryKey: schoolKeys.list(recentParams), queryFn: ({ signal }) => schoolsApi.list(recentParams, signal), ...OWNER_QUERY_OPTIONS })
  return (
    <SectionCard title="Recently created schools" description="The newest schools on the platform" action={<Button asChild variant="outline" size="sm"><Link href="/schools">All schools</Link></Button>}>
      {query.isPending ? (
        <div role="status" aria-busy="true" aria-label="Loading recent schools" className="space-y-2">
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-11 w-full" />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorPanel error={describeApiError(query.error, "load recent schools")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : query.data.items.length === 0 ? (
        <EmptyState icon={School} title="No schools yet" description="Schools appear here once you create them." />
      ) : (
        <Table className="min-w-[720px]">
          <caption className="sr-only">Recently created schools</caption>
          <TableHeader>
            <TableRow>
              <TableHead>School</TableHead>
              <TableHead>Subscription</TableHead>
              <TableHead>School status</TableHead>
              <TableHead>Access</TableHead>
              <TableHead>Created</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.data.items.map((school) => (
              <TableRow key={school.id}>
                <TableCell className="font-medium">
                  <Link href={`/schools/${school.id}`} className="rounded underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                    {school.name}
                  </Link>
                </TableCell>
                <TableCell>{school.subscription ? <SubscriptionBadge status={school.subscription.status} /> : <span className="text-muted-foreground">None</span>}</TableCell>
                <TableCell>
                  <SchoolAccountBadge status={school.status} />
                </TableCell>
                <TableCell>
                  <AccessBadge access={school.access} />
                </TableCell>
                <TableCell>{formatDate(school.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  )
}

/** The Overview page: analytics, the newest schools and system health, every figure from the backend. No revenue, payment, timetable, setup or administrator-growth figure exists in the contract. */
export function OverviewView() {
  const query = useAnalytics(ANALYTICS_MONTHS_DEFAULT)
  const analytics = query.data

  let top: React.ReactNode
  if (query.isPending) {
    top = (
      <div role="status" aria-busy="true" aria-label="Loading overview" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-28 rounded-xl" />
        ))}
      </div>
    )
  } else if (query.isError) {
    top = <ErrorPanel error={describeApiError(query.error, "load the overview")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
  } else if (analytics) {
    const metrics = overviewMetrics(analytics)
    top = (
      <>
        <section aria-label="Key metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <StatCard label="Total schools" value={formatNumber(metrics.totalSchools)} hint="All schools on the platform" icon={School} />
          <StatCard label="Active schools" value={formatNumber(metrics.activeSchools)} hint="School account is active" icon={Building2} />
          <StatCard label="Suspended schools" value={formatNumber(metrics.suspendedSchools)} hint="School account is suspended" icon={PauseCircle} />
          <StatCard label="Trial subscriptions" value={formatNumber(metrics.trialSubscriptions)} hint={`In force as of ${analytics.asOfDate}`} icon={CalendarClock} />
          <StatCard label="Active subscriptions" value={formatNumber(metrics.activeSubscriptions)} hint={`In force as of ${analytics.asOfDate}`} icon={CreditCard} />
          <StatCard label="Expired subscriptions" value={formatNumber(metrics.expiredSubscriptions)} hint="Ended, or marked expired" icon={XCircle} />
        </section>
        {isEmptyPlatform(analytics) ? null : (
          <section aria-label="Charts" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <SectionCard title="Schools created by month" description={`${formatNumber(schoolsCreatedInRange(analytics))} in the last ${analytics.schoolsCreatedByMonth.length} months (UTC)`}>
              <BarTrendChart
                data={schoolsCreatedData(analytics)}
                xKey="month"
                series={[{ key: "schools", label: "Schools created", color: "var(--chart-1)" }]}
                label={`Schools created per month over the last ${analytics.schoolsCreatedByMonth.length} months`}
              />
            </SectionCard>
            <SectionCard title="Subscriptions" description="Schools by subscription status">
              <SubscriptionDistribution analytics={analytics} />
            </SectionCard>
          </section>
        )}
        <EffectiveCountsNote analytics={analytics} />
      </>
    )
  }

  return (
    <>
      {top}
      <section aria-label="Health and recent schools" className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="xl:col-span-1">
          <HealthCard />
        </div>
        <div className="xl:col-span-2">
          <RecentSchools />
        </div>
      </section>
    </>
  )
}
