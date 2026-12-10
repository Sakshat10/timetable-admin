"use client"

import Link from "next/link"
import { SchoolActionsMenu } from "@/components/schools/school-actions-menu"
import { AccessBadge, SchoolAccountBadge, SubscriptionBadge } from "@/components/schools/school-badges"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { SchoolListItem } from "@/lib/api/schools"
import { schoolTypeLabel } from "@/lib/schools/labels"
import { formatDate } from "@/lib/utils/format"

const COLUMNS = ["School", "Short code", "Type", "Administrators", "Subscription", "School status", "Access", "Created"] as const

function Head() {
  return (
    <TableHeader>
      <TableRow>
        {COLUMNS.map((label) => (
          <TableHead key={label}>{label}</TableHead>
        ))}
        <TableHead className="w-12 text-right">
          <span className="sr-only">Actions</span>
        </TableHead>
      </TableRow>
    </TableHeader>
  )
}

/** The schools exactly as the backend returned them, in the backend's order (newest first). No client-side filtering or sorting happens here. */
export function SchoolsTable({ schools }: { schools: readonly SchoolListItem[] }) {
  return (
    <Table className="min-w-[940px]">
      <caption className="sr-only">Registered schools</caption>
      <Head />
      <TableBody>
        {schools.map((school) => (
          <TableRow key={school.id}>
            <TableCell className="font-medium">
              <Link href={`/schools/${school.id}`} className="rounded underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                {school.name}
              </Link>
            </TableCell>
            <TableCell className="font-mono text-xs">{school.code}</TableCell>
            <TableCell>{schoolTypeLabel(school.schoolType)}</TableCell>
            <TableCell className="tabular-nums">{school.adminCount}</TableCell>
            <TableCell>
              {school.subscription ? (
                <div className="flex flex-col items-start gap-1">
                  <SubscriptionBadge status={school.subscription.status} />
                  <span className="text-xs text-muted-foreground">
                    <span className="font-mono">{school.subscription.plan}</span> · ends {formatDate(school.subscription.endDate)}
                  </span>
                </div>
              ) : (
                <span className="text-muted-foreground">No subscription</span>
              )}
            </TableCell>
            <TableCell>
              <SchoolAccountBadge status={school.status} />
            </TableCell>
            <TableCell>
              <AccessBadge access={school.access} />
            </TableCell>
            <TableCell>{formatDate(school.createdAt)}</TableCell>
            <TableCell className="text-right">
              <SchoolActionsMenu school={school} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

/** Placeholder rows while the first page loads. */
export function SchoolsTableSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading schools" className="space-y-2">
      {Array.from({ length: 6 }, (_, index) => (
        <Skeleton key={index} className="h-11 w-full" />
      ))}
    </div>
  )
}
