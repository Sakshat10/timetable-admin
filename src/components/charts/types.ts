/** A row in a chart dataset: one category key plus numeric series values. */
export type ChartDatum = Record<string, string | number>

export interface ChartSeries {
  key: string
  label: string
  /** CSS color, normally a `var(--chart-n)` design token. */
  color: string
}
