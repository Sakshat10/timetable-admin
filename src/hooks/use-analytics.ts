"use client"

import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { analyticsApi } from "@/lib/api/analytics"
import { OWNER_QUERY_OPTIONS, ownerKeys } from "@/lib/schools/query"

/** GET /api/platform/analytics?months=. The Overview and Analytics pages use the same key for the same range, so they share one request and one cache entry. */
export const useAnalytics = (months: number) =>
  useQuery({ queryKey: ownerKeys.analytics(months), queryFn: ({ signal }) => analyticsApi.get(months, signal), placeholderData: keepPreviousData, ...OWNER_QUERY_OPTIONS })
