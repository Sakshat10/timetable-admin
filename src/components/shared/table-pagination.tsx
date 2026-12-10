import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"

export function TablePagination({
  page,
  pageCount,
  from,
  to,
  total,
  noun,
  qualifier = "sample ",
  disabled = false,
  onPageChange,
}: {
  page: number
  pageCount: number
  from: number
  to: number
  total: number
  /** Plural noun for the summary, e.g. "schools". */
  noun: string
  /** Word(s) before the noun in the summary. The mock tables say "sample "; a table of real records passes "". */
  qualifier?: string
  /** Disables both buttons, e.g. while another page is loading. */
  disabled?: boolean
  onPageChange: (page: number) => void
}) {
  return (
    <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {total === 0 ? `No ${noun}` : `Showing ${from}–${to} of ${total} ${qualifier}${noun}`}
      </p>
      {pageCount > 1 ? (
        <nav aria-label="Pagination" className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={disabled || page <= 1} onClick={() => onPageChange(page - 1)}>
            <ChevronLeft data-icon="inline-start" /> Previous
          </Button>
          <span className="text-xs text-muted-foreground tabular-nums">
            Page {page} of {pageCount}
          </span>
          <Button variant="outline" size="sm" disabled={disabled || page >= pageCount} onClick={() => onPageChange(page + 1)}>
            Next <ChevronRight data-icon="inline-end" />
          </Button>
        </nav>
      ) : null}
    </div>
  )
}
