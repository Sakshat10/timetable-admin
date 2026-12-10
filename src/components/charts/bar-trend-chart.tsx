"use client"

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { ChartDataTable } from "@/components/charts/chart-data-table"
import { buildChartConfig } from "@/components/charts/chart-utils"
import { cn } from "@/lib/utils"
import type { ChartDatum, ChartSeries } from "@/components/charts/types"

export function BarTrendChart({
  data,
  xKey,
  series,
  label,
  className,
}: {
  data: readonly ChartDatum[]
  xKey: string
  series: readonly ChartSeries[]
  label: string
  className?: string
}) {
  return (
    <figure className="m-0">
      <ChartContainer config={buildChartConfig(series)} className={cn("aspect-auto h-64 w-full", className)} role="img" aria-label={label}>
        <BarChart accessibilityLayer data={[...data]} margin={{ left: 0, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey={xKey} tickLine={false} axisLine={false} tickMargin={8} interval="preserveStartEnd" minTickGap={24} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
          <ChartTooltip cursor={{ fill: "var(--muted)" }} content={<ChartTooltipContent />} />
          {series.length > 1 ? <ChartLegend content={<ChartLegendContent />} /> : null}
          {series.map((s) => (
            <Bar key={s.key} dataKey={s.key} fill={`var(--color-${s.key})`} radius={[4, 4, 0, 0]} maxBarSize={28} />
          ))}
        </BarChart>
      </ChartContainer>
      <ChartDataTable caption={label} data={data} xKey={xKey} series={series} />
    </figure>
  )
}
