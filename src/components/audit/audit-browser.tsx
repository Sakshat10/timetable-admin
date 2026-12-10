"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { FilterX, ScrollText, SearchX } from "lucide-react"
import { Field, describedBy } from "@/components/forms/field"
import { EmptyState } from "@/components/dashboard/empty-state"
import { TableToolbar, type FilterOption } from "@/components/dashboard/table-toolbar"
import { ErrorPanel } from "@/components/shared/error-panel"
import { TablePagination } from "@/components/shared/table-pagination"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useDebouncedValue } from "@/hooks/use-debounced-value"
import { AUDIT_ACTOR_TYPES, AUDIT_FILTERABLE_ACTIONS, AUDIT_FILTERABLE_TARGET_TYPES, auditApi, type AuditEventItem } from "@/lib/api/audit"
import {
  auditControlsToSearchParams,
  buildAuditParams,
  hasActiveAuditFilters,
  initialAuditControls,
  parseAuditControls,
  safeMetadataEntries,
  shortId,
  validateAuditControls,
  type AuditControls,
} from "@/lib/audit/list-query"
import { auditActionLabel, auditActorLabel, auditTargetLabel, describeApiError } from "@/lib/schools/labels"
import { ALL, outOfRangePage, summarisePage } from "@/lib/schools/list-query"
import { OWNER_QUERY_OPTIONS, ownerKeys } from "@/lib/schools/query"
import { formatDateTime } from "@/lib/utils/format"

const SEARCH_DEBOUNCE_MS = 350

const withAll = (label: string, values: readonly string[], text: (value: string) => string): FilterOption[] => [{ value: ALL, label }, ...values.map((value) => ({ value, label: text(value) }))]
const actionOptions = withAll("All events", AUDIT_FILTERABLE_ACTIONS, auditActionLabel)
const actorOptions = withAll("All actors", AUDIT_ACTOR_TYPES, auditActorLabel)
const targetOptions = withAll("All targets", AUDIT_FILTERABLE_TARGET_TYPES, auditTargetLabel)

/** The URL is the filter state: it survives reload, back and forward, and can be shared. It holds filters only, never data. `replaceState` is synced by Next.js into useSearchParams. */
function writeControls(next: AuditControls) {
  const query = auditControlsToSearchParams(next).toString()
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`)
}

function MetadataCell({ event }: { event: AuditEventItem }) {
  const entries = safeMetadataEntries(event.metadata)
  if (entries.length === 0) return <span className="text-muted-foreground">—</span>
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">
        {entries.length} detail{entries.length === 1 ? "" : "s"}
      </summary>
      <dl className="mt-2 space-y-1">
        {entries.map((entry) => (
          <div key={entry.key} className="flex gap-2">
            <dt className="text-muted-foreground">{entry.label}:</dt>
            <dd className="break-all">{entry.value}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

function AuditTable({ items }: { items: readonly AuditEventItem[] }) {
  return (
    <Table className="min-w-[900px]">
      <caption className="sr-only">Platform audit events, newest first</caption>
      <TableHeader>
        <TableRow>
          <TableHead>When</TableHead>
          <TableHead>Event</TableHead>
          <TableHead>By</TableHead>
          <TableHead>School</TableHead>
          <TableHead>Concerns</TableHead>
          <TableHead>Details</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((event) => (
          <TableRow key={event.id}>
            <TableCell className="whitespace-nowrap">
              <time dateTime={event.createdAt}>{formatDateTime(event.createdAt)}</time>
            </TableCell>
            <TableCell className="font-medium">{auditActionLabel(event.action)}</TableCell>
            <TableCell>{event.actorName ?? auditActorLabel(event.actorType)}</TableCell>
            <TableCell>
              {event.schoolId ? (
                <Link href={`/schools/${event.schoolId}`} className="rounded underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                  {event.schoolName ?? shortId(event.schoolId)}
                  {event.schoolCode ? <span className="ml-1 font-mono text-xs text-muted-foreground">{event.schoolCode}</span> : null}
                </Link>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
            <TableCell className="text-sm">
              {auditTargetLabel(event.targetType)} <span className="font-mono text-xs text-muted-foreground" title={event.targetId}>{shortId(event.targetId)}</span>
            </TableCell>
            <TableCell>
              <MetadataCell event={event} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

/** The Audit Logs page body. The backend filters, searches, orders and pages; this shows what it returns and records no event of its own. */
export function AuditBrowser() {
  const searchParams = useSearchParams()
  const controls = useMemo(() => parseAuditControls(new URLSearchParams(searchParams.toString())), [searchParams])
  const errors = validateAuditControls(controls)

  // The search box is typed into immediately and reaches the URL (and so the backend) after a pause.
  const [searchText, setSearchText] = useState(controls.search)
  const [seenUrlSearch, setSeenUrlSearch] = useState(controls.search)
  if (controls.search !== seenUrlSearch) {
    // The URL changed under us (back/forward, Clear filters): follow it.
    setSeenUrlSearch(controls.search)
    setSearchText(controls.search)
  }
  const debouncedSearch = useDebouncedValue(searchText, SEARCH_DEBOUNCE_MS)
  useEffect(() => {
    const current = parseAuditControls(new URLSearchParams(window.location.search))
    if (current.search !== debouncedSearch.trim()) writeControls({ ...current, search: debouncedSearch, page: 1 })
  }, [debouncedSearch])

  const update = (patch: Partial<AuditControls>, resetPage = true) => writeControls({ ...parseAuditControls(new URLSearchParams(window.location.search)), ...patch, ...(resetPage ? { page: 1 } : {}) })
  const clear = () => {
    setSearchText("")
    writeControls(initialAuditControls)
  }

  const params = useMemo(() => buildAuditParams(controls), [controls])
  const query = useQuery({
    queryKey: ownerKeys.audit(params),
    queryFn: ({ signal }) => auditApi.list(params, signal),
    placeholderData: keepPreviousData,
    ...OWNER_QUERY_OPTIONS,
  })
  const data = query.data
  const fallbackPage = data && !query.isPlaceholderData ? outOfRangePage(data, data.items.length) : null
  useEffect(() => {
    if (fallbackPage !== null) update({ page: fallbackPage }, false)
  }, [fallbackPage])

  const filtered = hasActiveAuditFilters(controls)
  const refreshing = query.isFetching && !query.isPending
  const summary = data ? summarisePage(data, data.items.length) : null
  const advancedOpen = Boolean(controls.actorId || controls.schoolId || controls.targetId || controls.from || controls.to)

  let body: React.ReactNode
  if (query.isPending) {
    body = (
      <div role="status" aria-busy="true" aria-label="Loading audit events" className="space-y-2">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-11 w-full" />
        ))}
      </div>
    )
  } else if (query.isError) {
    body = <ErrorPanel error={describeApiError(query.error, "load audit events")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
  } else if (data && data.total === 0) {
    body = filtered ? (
      <div className="flex flex-col items-center gap-3">
        <EmptyState icon={SearchX} title="No audit events match your filters" description="Try a different search term or date range, or clear the filters." />
        <Button type="button" variant="outline" size="sm" onClick={clear}>
          Clear filters
        </Button>
      </div>
    ) : (
      <EmptyState icon={ScrollText} title="No audit events yet" description="Events appear here when schools are created or changed." />
    )
  } else if (data) {
    body = (
      <div aria-busy={refreshing} className={refreshing ? "opacity-60 transition-opacity" : undefined}>
        <AuditTable items={data.items} />
      </div>
    )
  }

  const idField = (key: "actorId" | "schoolId" | "targetId", label: string, placeholder = "00000000-0000-0000-0000-000000000000") => (
    <Field id={`audit-${key}`} label={label} error={errors[key]}>
      <Input
        id={`audit-${key}`}
        value={controls[key]}
        onChange={(event) => update({ [key]: event.target.value })}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={!!errors[key]}
        aria-describedby={describedBy(`audit-${key}`, errors[key])}
        className="font-mono text-xs"
      />
    </Field>
  )
  const dateField = (key: "from" | "to", label: string) => (
    <Field id={`audit-${key}`} label={label} error={errors[key]}>
      <Input id={`audit-${key}`} type="date" value={controls[key]} onChange={(event) => update({ [key]: event.target.value })} aria-invalid={!!errors[key]} aria-describedby={describedBy(`audit-${key}`, errors[key])} />
    </Field>
  )

  return (
    <div className="space-y-4">
      <TableToolbar
        searchLabel="Search audit events by school name or short code"
        searchPlaceholder="Search by school name or short code"
        search={searchText}
        onSearchChange={setSearchText}
        filters={[
          { id: "audit-action", label: "Filter by event", value: controls.action || ALL, options: actionOptions, onChange: (value) => update({ action: value === ALL ? "" : value }) },
          { id: "audit-actor-type", label: "Filter by actor", value: controls.actorType || ALL, options: actorOptions, onChange: (value) => update({ actorType: value === ALL ? "" : value }) },
          { id: "audit-target-type", label: "Filter by target", value: controls.targetType || ALL, options: targetOptions, onChange: (value) => update({ targetType: value === ALL ? "" : value }) },
        ]}
      />
      <details open={advancedOpen || undefined} className="rounded-lg border p-3">
        <summary className="cursor-pointer text-sm font-medium">More filters</summary>
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {idField("schoolId", "School ID")}
          {idField("actorId", "Actor ID")}
          {idField("targetId", "Target ID", "UUID, or 32-character hash")}
          {dateField("from", "From date (UTC)")}
          {dateField("to", "To date (UTC)")}
        </div>
      </details>
      {filtered ? (
        <Button type="button" variant="ghost" size="sm" onClick={clear}>
          <FilterX data-icon="inline-start" /> Clear filters
        </Button>
      ) : null}
      {body}
      {summary && !query.isError ? (
        <TablePagination page={summary.page} pageCount={summary.pageCount} from={summary.from} to={summary.to} total={summary.total} noun="events" qualifier="" disabled={query.isFetching} onPageChange={(page) => update({ page }, false)} />
      ) : null}
    </div>
  )
}
