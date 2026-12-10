"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Building2, Plus, SearchX } from "lucide-react"
import { EmptyState } from "@/components/dashboard/empty-state"
import { TableToolbar, type FilterOption } from "@/components/dashboard/table-toolbar"
import { SchoolsTable, SchoolsTableSkeleton } from "@/components/schools/schools-table"
import { ErrorPanel } from "@/components/shared/error-panel"
import { TablePagination } from "@/components/shared/table-pagination"
import { Button } from "@/components/ui/button"
import { useDebouncedValue } from "@/hooks/use-debounced-value"
import { schoolsApi } from "@/lib/api/schools"
import { describeApiError } from "@/lib/schools/labels"
import { ALL, buildListParams, hasActiveFilters, initialControls, outOfRangePage, summarisePage, type SchoolListControls } from "@/lib/schools/list-query"
import { OWNER_DATA_GC_MS, OWNER_DATA_STALE_MS, schoolKeys, shouldRetryOwnerQuery } from "@/lib/schools/query"

const SEARCH_DEBOUNCE_MS = 350

const schoolStatusOptions: FilterOption[] = [
  { value: ALL, label: "All school statuses" },
  { value: "ACTIVE", label: "Active" },
  { value: "SUSPENDED", label: "Suspended" },
]
const subscriptionOptions: FilterOption[] = [
  { value: ALL, label: "All subscriptions" },
  { value: "TRIAL", label: "Trial" },
  { value: "ACTIVE", label: "Active" },
  { value: "EXPIRED", label: "Expired" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "SUSPENDED", label: "Suspended" },
  { value: "NONE", label: "No subscription" },
]

/** The Schools page body: search and filters go to the backend as query parameters; the backend filters, orders and pages, and this shows what it returns. */
export function SchoolsBrowser() {
  const [controls, setControls] = useState<SchoolListControls>(initialControls)
  // The page belongs to the search term it was chosen under: when the (debounced) term changes, the page falls back to 1 in the SAME render, so no request is ever
  // sent for a new term on an old page number.
  const [pageFor, setPageFor] = useState("")
  const debouncedSearch = useDebouncedValue(controls.search, SEARCH_DEBOUNCE_MS)
  const page = pageFor === debouncedSearch ? controls.page : 1
  const params = useMemo(() => buildListParams({ ...controls, search: debouncedSearch, page }), [controls, debouncedSearch, page])

  const query = useQuery({
    queryKey: schoolKeys.list(params),
    queryFn: ({ signal }) => schoolsApi.list(params, signal),
    // keep the previous page on screen (dimmed) while the next one loads, instead of flashing the skeleton
    placeholderData: keepPreviousData,
    staleTime: OWNER_DATA_STALE_MS,
    gcTime: OWNER_DATA_GC_MS,
    retry: shouldRetryOwnerQuery,
  })

  const data = query.data
  // A page past the end (rows were removed, or a filter narrowed the result): go to the last real page.
  const fallbackPage = data && !query.isPlaceholderData ? outOfRangePage(data, data.items.length) : null
  const goToPage = (next: number) => {
    setPageFor(debouncedSearch)
    setControls((current) => ({ ...current, page: next }))
  }
  if (fallbackPage !== null) {
    // Adjusting state while rendering (React's documented pattern for state derived from other state): React re-renders at once with the corrected page.
    setPageFor(debouncedSearch)
    setControls((current) => ({ ...current, page: fallbackPage }))
  }

  const changeSearch = (search: string) => setControls((current) => ({ ...current, search }))
  const changeFilter = (patch: Partial<SchoolListControls>) => {
    setPageFor(debouncedSearch)
    setControls((current) => ({ ...current, ...patch, page: 1 }))
  }
  const filtered = hasActiveFilters(controls)
  const refreshing = query.isFetching && !query.isPending

  let body: React.ReactNode
  if (query.isPending) {
    body = <SchoolsTableSkeleton />
  } else if (query.isError) {
    body = <ErrorPanel error={describeApiError(query.error, "load schools")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
  } else if (data && data.items.length === 0 && data.total === 0) {
    body = filtered ? (
      <div className="flex flex-col items-center gap-3">
        <EmptyState icon={SearchX} title="No schools match your filters" description="Try a different search term, or clear the filters." />
        <Button type="button" variant="outline" size="sm" onClick={() => { setPageFor(""); setControls(initialControls) }}>
          Clear search and filters
        </Button>
      </div>
    ) : (
      <div className="flex flex-col items-center gap-3">
        <EmptyState icon={Building2} title="No schools yet" description="Schools appear here once you create them." />
        <Button asChild size="sm">
          <Link href="/schools/new">
            <Plus data-icon="inline-start" /> Create School
          </Link>
        </Button>
      </div>
    )
  } else if (data) {
    body = (
      <div aria-busy={refreshing} className={refreshing ? "opacity-60 transition-opacity" : undefined}>
        <SchoolsTable schools={data.items} />
      </div>
    )
  }

  const summary = data ? summarisePage(data, data.items.length) : null

  return (
    <div className="space-y-4">
      <TableToolbar
        searchLabel="Search schools by name or short code"
        searchPlaceholder="Search by name or short code"
        search={controls.search}
        onSearchChange={changeSearch}
        filters={[
          { id: "school-status", label: "Filter by school status", value: controls.status, options: schoolStatusOptions, onChange: (status) => changeFilter({ status }) },
          { id: "subscription-status", label: "Filter by subscription status", value: controls.subscriptionStatus, options: subscriptionOptions, onChange: (subscriptionStatus) => changeFilter({ subscriptionStatus }) },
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
          onPageChange={goToPage}
        />
      ) : null}
    </div>
  )
}
