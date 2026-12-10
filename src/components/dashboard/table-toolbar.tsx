"use client"

import { Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

export interface FilterOption {
  value: string
  label: string
}

export interface ToolbarFilter {
  id: string
  label: string
  value: string
  options: readonly FilterOption[]
  onChange: (value: string) => void
}

export function TableToolbar({
  searchLabel,
  searchPlaceholder,
  search,
  onSearchChange,
  filters,
}: {
  searchLabel: string
  searchPlaceholder: string
  search: string
  onSearchChange: (value: string) => void
  filters: readonly ToolbarFilter[]
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="relative flex-1 sm:max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          aria-label={searchLabel}
          placeholder={searchPlaceholder}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          className="h-9 pl-8"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {filters.map((filter) => (
          <Select key={filter.id} value={filter.value} onValueChange={filter.onChange}>
            <SelectTrigger aria-label={filter.label} className="h-9 min-w-40 flex-1 sm:flex-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {filter.options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ))}
      </div>
    </div>
  )
}
