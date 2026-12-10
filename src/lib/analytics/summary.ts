// Maps the backend's analytics reply onto what the Overview and Analytics pages show. Every figure is one the backend returned, or a plain sum or label of those
// figures. There is deliberately NO revenue, MRR, ARR, churn, growth-rate, conversion or administrator-growth calculation: the backend has no such data.

import type { PlatformAnalytics } from "../api/analytics.ts"

export interface OverviewMetrics {
  totalSchools: number
  activeSchools: number
  suspendedSchools: number
  trialSubscriptions: number
  activeSubscriptions: number
  expiredSubscriptions: number
}

/** The six headline counts, exactly as the backend returned them. */
export const overviewMetrics = (analytics: PlatformAnalytics): OverviewMetrics => ({
  totalSchools: analytics.schools.total,
  activeSchools: analytics.schools.active,
  suspendedSchools: analytics.schools.suspended,
  trialSubscriptions: analytics.subscriptions.trial,
  activeSubscriptions: analytics.subscriptions.active,
  expiredSubscriptions: analytics.subscriptions.expired,
})

export const isEmptyPlatform = (analytics: PlatformAnalytics): boolean => analytics.schools.total === 0

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const

/** "2026-03" becomes "Mar 2026". The backend's months are UTC calendar months. */
export function monthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month)
  const name = match ? MONTH_NAMES[Number(match[2]) - 1] : undefined
  return match && name ? `${name} ${match[1]}` : month
}

export interface MonthlyDatum {
  month: string
  schools: number
  [key: string]: string | number
}

/** One bar per month, oldest first (the backend's order), with the backend's counts. */
export const schoolsCreatedData = (analytics: PlatformAnalytics): MonthlyDatum[] => analytics.schoolsCreatedByMonth.map((entry) => ({ month: monthLabel(entry.month), schools: entry.count }))

/** Schools created within the months returned: a sum of the backend's own monthly counts. */
export const schoolsCreatedInRange = (analytics: PlatformAnalytics): number => analytics.schoolsCreatedByMonth.reduce((sum, entry) => sum + entry.count, 0)

export interface Slice {
  key: string
  label: string
  value: number
  color: string
}

const SUBSCRIPTION_SLICES = [
  { key: "active", label: "Active", color: "var(--chart-1)" },
  { key: "trial", label: "Trial", color: "var(--chart-2)" },
  { key: "expired", label: "Expired", color: "var(--chart-4)" },
  { key: "notStarted", label: "Not started", color: "var(--chart-3)" },
  { key: "cancelled", label: "Cancelled", color: "var(--chart-5)" },
  { key: "suspended", label: "Suspended", color: "var(--muted-foreground)" },
  { key: "none", label: "No subscription", color: "var(--border)" },
] as const

/** Subscription distribution as chart slices. Categories with no schools are left out of the chart (the table of counts still lists every one). */
export function subscriptionSlices(analytics: PlatformAnalytics): Slice[] {
  return SUBSCRIPTION_SLICES.map((slice) => ({ ...slice, value: analytics.subscriptions[slice.key] })).filter((slice) => slice.value > 0)
}

/** Every subscription category with its count, including zeros, in a fixed order. */
export const subscriptionCounts = (analytics: PlatformAnalytics): Array<{ key: string; label: string; value: number }> =>
  SUBSCRIPTION_SLICES.map((slice) => ({ key: slice.key, label: slice.label, value: analytics.subscriptions[slice.key] }))

export const schoolStatusSlices = (analytics: PlatformAnalytics): Slice[] =>
  [
    { key: "active", label: "Active", value: analytics.schools.active, color: "var(--chart-1)" },
    { key: "suspended", label: "Suspended", value: analytics.schools.suspended, color: "var(--chart-4)" },
  ].filter((slice) => slice.value > 0)

/** The month ranges offered as one-click choices. The input accepts any whole number from 1 to 60. */
export const MONTH_PRESETS = [3, 6, 12, 24, 60] as const
