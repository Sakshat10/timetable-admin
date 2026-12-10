// Turns the Schools page's controls into the backend's query parameters, and the backend's paging meta into page numbers. The backend is authoritative for both:
// filtering, searching and paging happen THERE; nothing here filters or sorts rows.

import { SCHOOL_STATUSES, SUBSCRIPTION_FILTERS, type SchoolListParams, type SchoolStatus, type SubscriptionFilter } from "../api/schools.ts"

export const PAGE_SIZE = 20
/** The backend refuses a search longer than this. */
export const SEARCH_MAX_LENGTH = 100
export const ALL = "all"

export interface SchoolListControls {
  /** What is in the search box. */
  search: string
  /** "all" or a school status. */
  status: string
  /** "all" or a subscription filter (a status, or NONE). */
  subscriptionStatus: string
  /** 1-based. */
  page: number
}

export const initialControls: SchoolListControls = { search: "", status: ALL, subscriptionStatus: ALL, page: 1 }

const isStatus = (value: string): value is SchoolStatus => (SCHOOL_STATUSES as readonly string[]).includes(value)
const isSubscriptionFilter = (value: string): value is SubscriptionFilter => (SUBSCRIPTION_FILTERS as readonly string[]).includes(value)

/** The query sent to the backend. A blank search, "all" and an unknown value are omitted rather than sent. */
export function buildListParams(controls: SchoolListControls): SchoolListParams {
  const search = controls.search.trim().slice(0, SEARCH_MAX_LENGTH)
  const page = Number.isInteger(controls.page) && controls.page >= 1 ? controls.page : 1
  return {
    ...(search !== "" ? { search } : {}),
    ...(isStatus(controls.status) ? { status: controls.status } : {}),
    ...(isSubscriptionFilter(controls.subscriptionStatus) ? { subscriptionStatus: controls.subscriptionStatus } : {}),
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  }
}

export const hasActiveFilters = (controls: SchoolListControls): boolean =>
  controls.search.trim() !== "" || isStatus(controls.status) || isSubscriptionFilter(controls.subscriptionStatus)

export interface PageSummary {
  /** 1-based position of the first row shown, 0 when there are none. */
  from: number
  to: number
  total: number
  page: number
  pageCount: number
}

/** Page numbers from the backend's meta (`total` is the count before paging). */
export function summarisePage(meta: { total: number; limit: number; offset: number }, shown: number): PageSummary {
  const pageCount = Math.max(1, Math.ceil(meta.total / meta.limit))
  const page = Math.floor(meta.offset / meta.limit) + 1
  return { from: shown === 0 ? 0 : meta.offset + 1, to: meta.offset + shown, total: meta.total, page, pageCount }
}

/** The page to move to when the requested one is past the end (rows were removed or a filter narrowed the result), or null when the page is fine. */
export function outOfRangePage(meta: { total: number; limit: number; offset: number }, shown: number): number | null {
  if (shown > 0 || meta.total === 0 || meta.offset === 0) return null
  return Math.max(1, Math.ceil(meta.total / meta.limit))
}
