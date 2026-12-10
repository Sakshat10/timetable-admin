import type { ChartDatum, ChartSeries } from "@/components/charts/types"

/** Screen-reader alternative to a chart: the same data as a visually hidden table. */
export function ChartDataTable({
  caption,
  data,
  xKey,
  series,
}: {
  caption: string
  data: readonly ChartDatum[]
  xKey: string
  series: readonly ChartSeries[]
}) {
  return (
    // sr-only goes on a wrapper: a <table> ignores the 1px width and would widen the page on narrow screens.
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{xKey}</th>
            {series.map((s) => (
              <th key={s.key} scope="col">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={String(row[xKey])}>
              <th scope="row">{row[xKey]}</th>
              {series.map((s) => (
                <td key={s.key}>{row[s.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
