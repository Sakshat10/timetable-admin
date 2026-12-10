import { z } from "zod"
import { api, type ApiClientInstance } from "./client.ts"

// GET /api/platform/health (Phase 4C). Three components, each a fixed status plus a fixed sentence written by the backend (it never copies an environment value, a
// path or an error message into it). There is no frontend, queue, host or version figure in the contract and none is shown. Status values are strings so a status
// the backend adds later is displayed, not rejected.

const status = z.string()

export const healthSchema = z.object({
  status,
  checkedAt: z.string(),
  components: z.object({
    backend: z.object({ status, detail: z.string(), latencyMs: z.number().optional(), uptimeSeconds: z.number().int().nonnegative() }),
    database: z.object({ status, detail: z.string(), latencyMs: z.number().optional() }),
    solver: z.object({ status, detail: z.string(), latencyMs: z.number().optional() }),
  }),
})
export type PlatformHealth = z.infer<typeof healthSchema>

export function createHealthApi(client: ApiClientInstance = api) {
  return {
    async get(signal?: AbortSignal): Promise<PlatformHealth> {
      return (await client.get("/api/platform/health", { schema: healthSchema, signal })).data
    },
  }
}

export const healthApi = createHealthApi()
