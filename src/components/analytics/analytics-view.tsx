"use client"

import { useState } from "react"
import { Building2, PauseCircle, School } from "lucide-react"
import { EffectiveCountsNote, SubscriptionDistribution } from "@/components/analytics/subscription-counts"
import { BarTrendChart } from "@/components/charts/bar-trend-chart"
import { DistributionChart } from "@/components/charts/distribution-chart"
import { EmptyState } from "@/components/dashboard/empty-state"
import { SectionCard } from "@/components/dashboard/section-card"
import { StatCard } from "@/components/dashboard/stat-card"
import { ErrorPanel } from "@/components/shared/error-panel"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { useAnalytics } from "@/hooks/use-analytics"
import { ANALYTICS_MONTHS_DEFAULT, ANALYTICS_MONTHS_MAX, ANALYTICS_MONTHS_MIN, parseMonths } from "@/lib/api/analytics"
import { MONTH_PRESETS, isEmptyPlatform, overviewMetrics, schoolStatusSlices, schoolsCreatedData, schoolsCreatedInRange } from "@/lib/analytics/summary"
import { describeApiError } from "@/lib/schools/labels"
import { formatDateTime, formatNumber } from "@/lib/utils/format"

function Loading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading analytics" className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-80 rounded-xl" />
    </div>
  )
}

/** The Analytics page body. Every figure is one the backend's analytics endpoint returned; there is no revenue, growth rate, churn or conversion figure because the backend has none. */
export function AnalyticsView() {
  const [input, setInput] = useState(String(ANALYTICS_MONTHS_DEFAULT))
  // The range the query uses: the last VALID value typed. An invalid entry is explained and never sent.
  const [months, setMonths] = useState(ANALYTICS_MONTHS_DEFAULT)
  const invalid = parseMonths(input) === null
  const query = useAnalytics(months)

  const choose = (value: string) => {
    setInput(value)
    const parsed = parseMonths(value)
    if (parsed !== null) setMonths(parsed)
  }

  const analytics = query.data
  let body: React.ReactNode
  if (query.isPending) body = <Loading />
  else if (query.isError) body = <ErrorPanel error={describeApiError(query.error, "load analytics")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
  else if (analytics && isEmptyPlatform(analytics)) body = <EmptyState icon={School} title="No schools yet" description="Analytics appear here once schools have been created." />
  else if (analytics) {
    const metrics = overviewMetrics(analytics)
    const refreshing = query.isFetching
    body = (
      <div aria-busy={refreshing} className={refreshing ? "space-y-4 opacity-60 transition-opacity" : "space-y-4"}>
        <section aria-label="Schools" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Total schools" value={formatNumber(metrics.totalSchools)} hint="All schools on the platform" icon={School} />
          <StatCard label="Active schools" value={formatNumber(metrics.activeSchools)} hint="School account is active" icon={Building2} />
          <StatCard label="Suspended schools" value={formatNumber(metrics.suspendedSchools)} hint="School account is suspended" icon={PauseCircle} />
        </section>
        <SectionCard title="Schools created by month" description={`${formatNumber(schoolsCreatedInRange(analytics))} created in the last ${analytics.schoolsCreatedByMonth.length} months (UTC)`}>
          <BarTrendChart
            data={schoolsCreatedData(analytics)}
            xKey="month"
            series={[{ key: "schools", label: "Schools created", color: "var(--chart-1)" }]}
            label={`Schools created per month over the last ${analytics.schoolsCreatedByMonth.length} months`}
          />
        </SectionCard>
        <section aria-label="Distribution" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SectionCard title="Subscriptions" description="Schools by subscription status">
            <SubscriptionDistribution analytics={analytics} />
          </SectionCard>
          <SectionCard title="School accounts" description="Active and suspended">
            {schoolStatusSlices(analytics).length > 0 ? <DistributionChart slices={schoolStatusSlices(analytics)} label="Schools by account status" /> : null}
          </SectionCard>
        </section>
        <EffectiveCountsNote analytics={analytics} />
        <p className="text-xs text-muted-foreground">
          Generated <time dateTime={analytics.generatedAt}>{formatDateTime(analytics.generatedAt)}</time> · as of {analytics.asOfDate}
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="analytics-months">Months to show</Label>
          <Input
            id="analytics-months"
            inputMode="numeric"
            value={input}
            onChange={(event) => choose(event.target.value)}
            aria-invalid={invalid}
            aria-describedby="analytics-months-hint"
            className="w-32"
          />
        </div>
        <div role="group" aria-label="Preset ranges" className="flex flex-wrap gap-2">
          {MONTH_PRESETS.map((preset) => (
            <Button key={preset} type="button" variant={months === preset && !invalid ? "secondary" : "outline"} size="sm" aria-pressed={months === preset && !invalid} onClick={() => choose(String(preset))}>
              {preset} months
            </Button>
          ))}
        </div>
      </div>
      <p id="analytics-months-hint" className={invalid ? "text-xs text-destructive" : "text-xs text-muted-foreground"} role={invalid ? "alert" : undefined}>
        {invalid ? `Enter a whole number from ${ANALYTICS_MONTHS_MIN} to ${ANALYTICS_MONTHS_MAX}. Showing the last valid range (${months} months).` : `A whole number from ${ANALYTICS_MONTHS_MIN} to ${ANALYTICS_MONTHS_MAX}.`}
      </p>
      {body}
    </div>
  )
}

