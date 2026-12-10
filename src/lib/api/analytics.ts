import { z } from "zod"
import { api, type ApiClientInstance } from "./client.ts"

// GET /api/platform/analytics?months= (Phase 4C). The backend derives every number from its database in two aggregate queries; there is no revenue, payment, usage,
// growth-rate or churn figure in the reply and none is computed here. Everything is UTC.

export const ANALYTICS_MONTHS_MIN = 1
export const ANALYTICS_MONTHS_MAX = 60
export const ANALYTICS_MONTHS_DEFAULT = 12

const count = z.number().int().nonnegative()

export const analyticsSchema = z.object({
  generatedAt: z.string(),
  timeZone: z.string(),
  /** The UTC calendar date the subscription counts are judged on. */
  asOfDate: z.string(),
  /** Days after its end date that an ACTIVE or TRIAL subscription still counts as in force. */
  subscriptionGraceDays: count,
  schools: z.object({ total: count, active: count, suspended: count }),
  /** EFFECTIVE as of `asOfDate`, mutually exclusive, and adding up to `schools.total`: a school with an ACTIVE subscription past its end date plus grace is counted as expired. */
  subscriptions: z.object({ active: count, trial: count, expired: count, notStarted: count, cancelled: count, suspended: count, none: count }),
  schoolsCreatedByMonth: z.array(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), count })),
})
export type PlatformAnalytics = z.infer<typeof analyticsSchema>

/** A month range the backend accepts (a whole number from 1 to 60), or null for anything else. Pure, so the form and the tests share the rule. */
export function parseMonths(value: string | number): number | null {
  const text = String(value).trim()
  if (!/^\d{1,3}$/.test(text)) return null
  const months = Number(text)
  return months >= ANALYTICS_MONTHS_MIN && months <= ANALYTICS_MONTHS_MAX ? months : null
}

export function createAnalyticsApi(client: ApiClientInstance = api) {
  return {
    async get(months: number = ANALYTICS_MONTHS_DEFAULT, signal?: AbortSignal): Promise<PlatformAnalytics> {
      // A programming error, not a runtime condition: callers pass a validated range (the page parses the input first).
      if (parseMonths(months) === null) throw new RangeError(`months must be a whole number from ${ANALYTICS_MONTHS_MIN} to ${ANALYTICS_MONTHS_MAX}`)
      return (await client.get("/api/platform/analytics", { schema: analyticsSchema, query: { months }, signal })).data
    },
  }
}

export const analyticsApi = createAnalyticsApi()
