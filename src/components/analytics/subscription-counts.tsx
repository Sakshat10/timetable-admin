import { DistributionChart } from "@/components/charts/distribution-chart"
import type { PlatformAnalytics } from "@/lib/api/analytics"
import { subscriptionCounts, subscriptionSlices } from "@/lib/analytics/summary"
import { formatNumber } from "@/lib/utils/format"

/** The backend's seven effective subscription categories as a donut (non-empty ones) and a table (all of them). */
export function SubscriptionDistribution({ analytics }: { analytics: PlatformAnalytics }) {
  const slices = subscriptionSlices(analytics)
  return (
    <div className="space-y-4">
      {slices.length > 0 ? <DistributionChart slices={slices} label={`Schools by subscription, as of ${analytics.asOfDate}`} /> : <p className="text-sm text-muted-foreground">No schools yet.</p>}
      <details className="text-sm">
        <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Show every category</summary>
        <table className="mt-2 w-full text-sm">
          <caption className="sr-only">Schools by effective subscription status</caption>
          <tbody className="divide-y">
            {subscriptionCounts(analytics).map((row) => (
              <tr key={row.key}>
                <th scope="row" className="py-1.5 text-left font-normal">
                  {row.label}
                </th>
                <td className="py-1.5 text-right tabular-nums">{formatNumber(row.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}

/** Why the subscription counts here can differ from the status shown on a school: the counts are judged as of a date. */
export function EffectiveCountsNote({ analytics }: { analytics: PlatformAnalytics }) {
  return (
    <p className="text-xs text-muted-foreground">
      Subscription counts are as of {analytics.asOfDate} ({analytics.timeZone}). A school whose Active or Trial subscription ended
      {analytics.subscriptionGraceDays > 0 ? ` more than ${analytics.subscriptionGraceDays} day${analytics.subscriptionGraceDays === 1 ? "" : "s"} ago` : " before that date"} is counted as expired here,
      even if its stored status is still Active, so these counts can differ from the status shown for a school.
    </p>
  )
}
