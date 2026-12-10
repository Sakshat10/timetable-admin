"use client"

import { Cell, Pie, PieChart } from "recharts"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { formatNumber } from "@/lib/utils/format"

export interface DistributionSlice {
  key: string
  label: string
  value: number
  color: string
}

/** Donut with an always-visible legend listing every value, so identity never relies on color alone. */
export function DistributionChart({ slices, label }: { slices: readonly DistributionSlice[]; label: string }) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  const config: ChartConfig = Object.fromEntries(slices.map((s) => [s.key, { label: s.label, color: s.color }]))
  const data = slices.map((s) => ({ name: s.key, value: s.value }))

  return (
    <figure className="m-0 flex flex-col items-center gap-6 sm:flex-row">
      <ChartContainer config={config} className="aspect-square size-48 shrink-0" role="img" aria-label={label}>
        <PieChart accessibilityLayer>
          <ChartTooltip content={<ChartTooltipContent hideLabel nameKey="name" />} />
          <Pie data={data} dataKey="value" nameKey="name" innerRadius={52} outerRadius={80} paddingAngle={2} strokeWidth={0}>
            {slices.map((s) => (
              <Cell key={s.key} fill={`var(--color-${s.key})`} />
            ))}
          </Pie>
        </PieChart>
      </ChartContainer>
      <figcaption className="w-full">
        <ul className="space-y-3">
          {slices.map((s) => (
            <li key={s.key} className="flex items-center justify-between gap-4 text-sm">
              <span className="flex items-center gap-2">
                <span className="size-2.5 rounded-sm" style={{ backgroundColor: s.color }} aria-hidden="true" />
                {s.label}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {formatNumber(s.value)} · {total > 0 ? Math.round((s.value / total) * 100) : 0}%
              </span>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  )
}
