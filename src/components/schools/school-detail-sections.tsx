import Link from "next/link"
import { Button } from "@/components/ui/button"
import { SectionCard } from "@/components/dashboard/section-card"
import { AccessBadge, SchoolAccountBadge } from "@/components/schools/school-badges"
import { CopyButton } from "@/components/shared/copy-button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { SchoolAuditEvent, SchoolDetail } from "@/lib/api/schools"
import { accessCodeExplanation, auditActionLabel, auditActorLabel, auditTargetLabel, schoolTypeLabel } from "@/lib/schools/labels"
import { formatDate, formatDateTime } from "@/lib/utils/format"

// The sections of the school details page. Every value is a field of the backend's GET /api/platform/schools/:id reply. There is deliberately NO usage, revenue,
// invoice, payment, last-activity or last-login section: the backend returns none of those, and this page does not make them up.

function DetailList({ items }: { items: readonly { label: string; value: React.ReactNode }[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {items.map(({ label, value }) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 text-sm break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function SchoolOverviewSection({ school }: { school: SchoolDetail }) {
  return (
    <SectionCard title="School overview" description="Identity and current status">
      <DetailList
        items={[
          { label: "Name", value: school.name },
          {
            label: "School UUID",
            value: (
              <span className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-xs">{school.id}</code>
                <CopyButton value={school.id} label="School UUID" variant="ghost" size="icon-sm" />
              </span>
            ),
          },
          { label: "Short code", value: <code className="font-mono text-xs">{school.code}</code> },
          { label: "School type", value: schoolTypeLabel(school.schoolType) },
          { label: "Created", value: <time dateTime={school.createdAt}>{formatDate(school.createdAt)}</time> },
          { label: "School status", value: <SchoolAccountBadge status={school.status} /> },
          {
            label: "Access",
            value: (
              <span className="flex flex-col items-start gap-1">
                <AccessBadge access={school.access} />
                {school.access.allowed ? null : <span className="text-xs text-muted-foreground">{accessCodeExplanation(school.access.code)}</span>}
              </span>
            ),
          },
        ]}
      />
    </SectionCard>
  )
}

export function SchoolAuditSection({ schoolId, events }: { schoolId: string; events: readonly SchoolAuditEvent[] }) {
  return (
    <SectionCard
      title="Recent audit events"
      description="The 20 most recent platform actions on this school"
      action={
        <Button asChild variant="outline" size="sm">
          <Link href={`/audit-logs?schoolId=${schoolId}`}>All events for this school</Link>
        </Button>
      }
    >
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">No audit events have been recorded for this school.</p>
      ) : (
        <Table>
          <caption className="sr-only">Recent audit events for this school</caption>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Event</TableHead>
              <TableHead>By</TableHead>
              <TableHead>Concerns</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {events.map((event) => (
              <TableRow key={event.id}>
                <TableCell className="whitespace-nowrap">
                  <time dateTime={event.createdAt}>{formatDateTime(event.createdAt)}</time>
                </TableCell>
                <TableCell className="font-medium">{auditActionLabel(event.action)}</TableCell>
                <TableCell>{auditActorLabel(event.actorType)}</TableCell>
                <TableCell>{auditTargetLabel(event.targetType)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  )
}
