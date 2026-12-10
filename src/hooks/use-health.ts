"use client"

import { useQuery } from "@tanstack/react-query"
import { healthApi } from "@/lib/api/health"
import { OWNER_QUERY_OPTIONS, ownerKeys } from "@/lib/schools/query"

/** GET /api/platform/health. The Overview card and the System Health page share this key. */
export const useHealth = () => useQuery({ queryKey: ownerKeys.health, queryFn: ({ signal }) => healthApi.get(signal), ...OWNER_QUERY_OPTIONS })
