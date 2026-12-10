"use client"

import { CheckCircle2, CircleHelp, Database, LoaderCircle, RefreshCw, Server, TriangleAlert, Cpu, XCircle, type LucideIcon } from "lucide-react"
import { SectionCard } from "@/components/dashboard/section-card"
import { ErrorPanel } from "@/components/shared/error-panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { useHealth } from "@/hooks/use-health"
import type { PlatformHealth } from "@/lib/api/health"
import { formatLatency, formatUptime, healthLabel, healthTone, overallExplanation, type HealthTone } from "@/lib/health/labels"
import { describeApiError } from "@/lib/schools/labels"
import { formatDateTime } from "@/lib/utils/format"

const TONES: Record<HealthTone, { variant: "success" | "warning" | "destructive" | "secondary"; icon: LucideIcon }> = {
  healthy: { variant: "success", icon: CheckCircle2 },
  degraded: { variant: "warning", icon: TriangleAlert },
  unavailable: { variant: "destructive", icon: XCircle },
  unknown: { variant: "secondary", icon: CircleHelp },
}

/** Status is always icon + label, never colour alone. */
export function HealthBadge({ status }: { status: string }) {
  const { variant, icon: Icon } = TONES[healthTone(status)]
  return (
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {healthLabel(status)}
    </Badge>
  )
}

function ComponentCard({ title, icon: Icon, status, detail, facts }: { title: string; icon: LucideIcon; status: string; detail: string; facts: Array<[string, string]> }) {
  return (
    <Card size="sm" className="shadow-xs">
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <span className="flex size-7 items-center justify-center rounded-md bg-accent text-accent-foreground">
              <Icon className="size-4" aria-hidden="true" />
            </span>
            {title}
          </div>
          <HealthBadge status={status} />
        </div>
        <p className="text-sm">{detail}</p>
        {facts.length > 0 ? (
          <dl className="grid grid-cols-2 gap-2 border-t pt-3 text-xs">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 text-sm font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </CardContent>
    </Card>
  )
}

export function HealthComponents({ health }: { health: PlatformHealth }) {
  const { backend, database, solver } = health.components
  return (
    <section aria-label="Components" className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <ComponentCard title="Platform API" icon={Server} status={backend.status} detail={backend.detail} facts={[["Process uptime", formatUptime(backend.uptimeSeconds)], ...(backend.latencyMs !== undefined ? [["Latency", formatLatency(backend.latencyMs)] as [string, string]] : [])]} />
      <ComponentCard title="Database" icon={Database} status={database.status} detail={database.detail} facts={database.latencyMs !== undefined ? [["Latency", formatLatency(database.latencyMs)]] : []} />
      <ComponentCard title="Timetable solver" icon={Cpu} status={solver.status} detail={solver.detail} facts={solver.latencyMs !== undefined ? [["Latency", formatLatency(solver.latencyMs)]] : []} />
    </section>
  )
}

/** The System Health page body: GET /api/platform/health. Only what the backend reports is shown; a failure to reach the endpoint is an error, never an "unavailable" status. */
export function HealthView() {
  const query = useHealth()
  if (query.isPending) {
    return (
      <div role="status" aria-busy="true" aria-label="Loading system health" className="space-y-4">
        <Skeleton className="h-24 rounded-xl" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-40 rounded-xl" />
          ))}
        </div>
      </div>
    )
  }
  if (query.isError) {
    return <ErrorPanel error={describeApiError(query.error, "check system health")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
  }
  const health = query.data
  return (
    <div className="space-y-4">
      <SectionCard
        title="Overall status"
        description={overallExplanation(health.status)}
        action={
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
            {query.isFetching ? <LoaderCircle className="animate-spin" data-icon="inline-start" aria-hidden="true" /> : <RefreshCw data-icon="inline-start" />}
            {query.isFetching ? "Checking…" : "Check again"}
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <HealthBadge status={health.status} />
          <span className="text-xs text-muted-foreground">
            Checked <time dateTime={health.checkedAt}>{formatDateTime(health.checkedAt)}</time>
          </span>
        </div>
      </SectionCard>
      <HealthComponents health={health} />
      <p className="text-xs text-muted-foreground">
        These are the checks the platform API runs on itself. The platform does not report queue, host, version or historical uptime figures, so none is shown here.
      </p>
    </div>
  )
}
