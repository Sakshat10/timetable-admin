"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { CalendarPlus, CreditCard, Eye, MoreHorizontal, Pencil, Plus, SearchX } from "lucide-react"
import { EmptyState } from "@/components/dashboard/empty-state"
import { StatCard } from "@/components/dashboard/stat-card"
import { TableToolbar, type FilterOption } from "@/components/dashboard/table-toolbar"
import { EffectiveCountsNote } from "@/components/analytics/subscription-counts"
import { AccessBadge, SchoolAccountBadge, SubscriptionBadge } from "@/components/schools/school-badges"
import { SubscriptionDialog, type SubscriptionDialogMode } from "@/components/subscriptions/subscription-dialog"
import { ErrorPanel } from "@/components/shared/error-panel"
import { TablePagination } from "@/components/shared/table-pagination"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useAnalytics } from "@/hooks/use-analytics"
import { useDebouncedValue } from "@/hooks/use-debounced-value"
import { schoolsApi, type SchoolListItem } from "@/lib/api/schools"
import { ANALYTICS_MONTHS_DEFAULT } from "@/lib/api/analytics"
import { describeApiError } from "@/lib/schools/labels"
import { ALL, buildListParams, hasActiveFilters, initialControls, outOfRangePage, summarisePage, type SchoolListControls } from "@/lib/schools/list-query"
import { OWNER_QUERY_OPTIONS, schoolKeys } from "@/lib/schools/query"
import { formatDate, formatNumber } from "@/lib/utils/format"

const SEARCH_DEBOUNCE_MS = 350

const statusOptions: FilterOption[] = [
  { value: ALL, label: "All subscription statuses" },
  { value: "TRIAL", label: "Trial" },
  { value: "ACTIVE", label: "Active" },
  { value: "EXPIRED", label: "Expired" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "SUSPENDED", label: "Suspended" },
  { value: "NONE", label: "No subscription" },
]
const schoolOptions: FilterOption[] = [
  { value: ALL, label: "All school statuses" },
  { value: "ACTIVE", label: "School active" },
  { value: "SUSPENDED", label: "School suspended" },
]

function Counts() {
  const query = useAnalytics(ANALYTICS_MONTHS_DEFAULT)
  if (query.isError) return <ErrorPanel error={describeApiError(query.error, "load subscription counts")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
  const analytics = query.data
  return (
    <div className="space-y-2">
      <section aria-label="Subscription counts" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {query.isPending || !analytics ? (
          [0, 1, 2].map((key) => <Skeleton key={key} className="h-28 rounded-xl" />)
        ) : (
          <>
            <StatCard label="Active" value={formatNumber(analytics.subscriptions.active)} hint="Subscription in force" icon={CreditCard} />
            <StatCard label="Trial" value={formatNumber(analytics.subscriptions.trial)} hint="Trial in force" icon={CreditCard} />
            <StatCard label="Expired" value={formatNumber(analytics.subscriptions.expired)} hint="Ended, or marked expired" icon={CreditCard} />
          </>
        )}
      </section>
      {analytics ? <EffectiveCountsNote analytics={analytics} /> : null}
    </div>
  )
}

function Actions({ school, onPick }: { school: SchoolListItem; onPick: (mode: SubscriptionDialogMode) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Subscription actions for ${school.name}`}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Subscription</DropdownMenuLabel>
        {school.subscription ? (
          <>
            <DropdownMenuItem onSelect={() => onPick("update")}>
              <Pencil /> Update subscription
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onPick("extend")}>
              <CalendarPlus /> Extend subscription
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem onSelect={() => onPick("create")}>
            <Plus /> Create subscription
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`/schools/${school.id}`}>
            <Eye /> View school
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The Subscriptions page body. There is no platform-wide subscriptions endpoint, so this lists schools (GET /api/platform/schools) with their stored subscription and
 * the backend's access verdict. Filtering, searching and paging are the backend's. Plan, status and dates can be changed here; there are no prices, invoices or payments.
 */
export function SubscriptionsBrowser() {
  const [controls, setControls] = useState<SchoolListControls>(initialControls)
  const [pageFor, setPageFor] = useState("")
  const [target, setTarget] = useState<{ school: SchoolListItem; mode: SubscriptionDialogMode } | null>(null)
  const debouncedSearch = useDebouncedValue(controls.search, SEARCH_DEBOUNCE_MS)
  const page = pageFor === debouncedSearch ? controls.page : 1
  const params = useMemo(() => buildListParams({ ...controls, search: debouncedSearch, page }), [controls, debouncedSearch, page])

  const query = useQuery({ queryKey: schoolKeys.list(params), queryFn: ({ signal }) => schoolsApi.list(params, signal), placeholderData: keepPreviousData, ...OWNER_QUERY_OPTIONS })
  const data = query.data
  const fallbackPage = data && !query.isPlaceholderData ? outOfRangePage(data, data.items.length) : null
  if (fallbackPage !== null) {
    setPageFor(debouncedSearch)
    setControls((current) => ({ ...current, page: fallbackPage }))
  }
  const changeFilter = (patch: Partial<SchoolListControls>) => {
    setPageFor(debouncedSearch)
    setControls((current) => ({ ...current, ...patch, page: 1 }))
  }
  const filtered = hasActiveFilters(controls)
  const refreshing = query.isFetching && !query.isPending
  const summary = data ? summarisePage(data, data.items.length) : null

  let body: React.ReactNode
  if (query.isPending) {
    body = (
      <div role="status" aria-busy="true" aria-label="Loading subscriptions" className="space-y-2">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-11 w-full" />
        ))}
      </div>
    )
  } else if (query.isError) {
    body = <ErrorPanel error={describeApiError(query.error, "load subscriptions")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
  } else if (data && data.total === 0) {
    body = filtered ? (
      <div className="flex flex-col items-center gap-3">
        <EmptyState icon={SearchX} title="No subscriptions match your filters" description="Try a different search term, or clear the filters." />
        <Button type="button" variant="outline" size="sm" onClick={() => { setPageFor(""); setControls(initialControls) }}>
          Clear search and filters
        </Button>
      </div>
    ) : (
      <EmptyState icon={CreditCard} title="No schools yet" description="Subscriptions belong to schools. Create a school to set one up." />
    )
  } else if (data) {
    body = (
      <div aria-busy={refreshing} className={refreshing ? "opacity-60 transition-opacity" : undefined}>
        <Table className="min-w-[900px]">
          <caption className="sr-only">Subscriptions by school</caption>
          <TableHeader>
            <TableRow>
              <TableHead>School</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Subscription status</TableHead>
              <TableHead>Period</TableHead>
              <TableHead>School status</TableHead>
              <TableHead>Access</TableHead>
              <TableHead className="w-12 text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((school) => (
              <TableRow key={school.id}>
                <TableCell className="font-medium">
                  <Link href={`/schools/${school.id}`} className="rounded underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                    {school.name}
                  </Link>
                  <span className="ml-2 font-mono text-xs text-muted-foreground">{school.code}</span>
                </TableCell>
                <TableCell className="font-mono text-xs">{school.subscription?.plan ?? <span className="font-sans text-muted-foreground">—</span>}</TableCell>
                <TableCell>{school.subscription ? <SubscriptionBadge status={school.subscription.status} /> : <span className="text-muted-foreground">No subscription</span>}</TableCell>
                <TableCell className="whitespace-nowrap text-sm">
                  {school.subscription ? `${formatDate(school.subscription.startDate)} to ${formatDate(school.subscription.endDate)}` : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell>
                  <SchoolAccountBadge status={school.status} />
                </TableCell>
                <TableCell>
                  <AccessBadge access={school.access} />
                </TableCell>
                <TableCell className="text-right">
                  <Actions school={school} onPick={(mode) => setTarget({ school, mode })} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <Counts />
      <TableToolbar
        searchLabel="Search subscriptions by school name or short code"
        searchPlaceholder="Search by school name or short code"
        search={controls.search}
        onSearchChange={(search) => setControls((current) => ({ ...current, search }))}
        filters={[
          { id: "subscription-status", label: "Filter by subscription status", value: controls.subscriptionStatus, options: statusOptions, onChange: (subscriptionStatus) => changeFilter({ subscriptionStatus }) },
          { id: "school-status", label: "Filter by school status", value: controls.status, options: schoolOptions, onChange: (status) => changeFilter({ status }) },
        ]}
      />
      {body}
      {summary && !query.isError ? (
        <TablePagination
          page={summary.page}
          pageCount={summary.pageCount}
          from={summary.from}
          to={summary.to}
          total={summary.total}
          noun="schools"
          qualifier=""
          disabled={query.isFetching}
          onPageChange={(next) => {
            setPageFor(debouncedSearch)
            setControls((current) => ({ ...current, page: next }))
          }}
        />
      ) : null}
      <p className="text-xs text-muted-foreground">
        The status shown in the table is the stored one. The counts above are judged as of today, so a school whose Active subscription has ended counts as expired above while its stored status can still read Active.
        A subscription is separate from the school account: changing one never suspends or reactivates the school.
      </p>
      {target ? <SubscriptionDialog school={target.school} subscription={target.school.subscription} mode={target.mode} open onOpenChange={(open) => !open && setTarget(null)} /> : null}
    </div>
  )
}
