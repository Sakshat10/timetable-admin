import type { ChartConfig } from "@/components/ui/chart"
import type { ChartSeries } from "@/components/charts/types"

export function buildChartConfig(series: readonly ChartSeries[]): ChartConfig {
  return Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: s.color }]))
}
