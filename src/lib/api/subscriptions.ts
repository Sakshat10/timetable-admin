import { z } from "zod"
import { api, type ApiClientInstance } from "./client.ts"
import { SUBSCRIPTION_STATUSES, schoolPath, schoolSubscriptionViewSchema } from "./schools.ts"

// The owner API for ONE school's subscription (Phase 4C), mirroring the backend's platform-subscription module. There are no prices, invoices or payments in the
// contract and none here. A subscription is SEPARATE from the school account: none of these calls changes whether the school is suspended, and `access` in every reply
// is the backend's own verdict on the combined effect (the portal never recomputes it).

/** The reply of every subscription call. `changedFields` is present only on an update: which of plan, status, startDate, endDate the backend actually changed. */
export const subscriptionResultSchema = schoolSubscriptionViewSchema.extend({ changedFields: z.array(z.string()).optional() })
export type SubscriptionResult = z.infer<typeof subscriptionResultSchema>

/** What may be chosen when a subscription is created (the backend refuses the other statuses at creation). */
export const CREATE_SUBSCRIPTION_STATUSES = ["TRIAL", "ACTIVE"] as const
/** The statuses an owner may set by hand on an existing subscription: all of them. */
export const UPDATE_SUBSCRIPTION_STATUSES = SUBSCRIPTION_STATUSES
/** The backend's cap on `days` for an extension. */
export const MAX_EXTENSION_DAYS = 3660

/** POST /api/platform/schools/:id/subscription. The backend field names, exactly. */
export interface CreateSubscriptionRequest {
  plan: string
  status?: (typeof CREATE_SUBSCRIPTION_STATUSES)[number]
  startDate: string
  endDate: string
}

/** PATCH /api/platform/schools/:id/subscription. At least one field; only what changes should be sent. */
export interface UpdateSubscriptionRequest {
  plan?: string
  status?: (typeof SUBSCRIPTION_STATUSES)[number]
  startDate?: string
  endDate?: string
}

/** POST /api/platform/schools/:id/subscription/extend. EXACTLY ONE of a new end date or a number of days added to the current end date. */
export type ExtendSubscriptionRequest = { endDate: string; days?: never } | { days: number; endDate?: never }

export interface SubscriptionChange {
  message: string
  result: SubscriptionResult
}

export function createSubscriptionsApi(client: ApiClientInstance = api) {
  const change = async (promise: Promise<{ data: SubscriptionResult; message: string }>): Promise<SubscriptionChange> => {
    const { data, message } = await promise
    return { message, result: data }
  }

  return {
    /** GET .../subscription. `subscription` is null for a school that has none (it is then unmetered). */
    async get(id: string, signal?: AbortSignal): Promise<SubscriptionResult> {
      return (await client.get(schoolPath(id, "/subscription"), { schema: subscriptionResultSchema, signal })).data
    },

    /** POST .../subscription. Only for a school with none: a second one is a 409 SUBSCRIPTION_EXISTS. */
    create: (id: string, body: CreateSubscriptionRequest) => change(client.post(schoolPath(id, "/subscription"), { schema: subscriptionResultSchema, body })),

    /** PATCH .../subscription. A request that changes nothing is a 409 NO_CHANGE; a school with no subscription is a 404 SUBSCRIPTION_NOT_FOUND. */
    update: (id: string, body: UpdateSubscriptionRequest) => change(client.patch(schoolPath(id, "/subscription"), { schema: subscriptionResultSchema, body })),

    /** POST .../subscription/extend. Moves the end date later and nothing else: it never changes the status and never touches the school account. */
    extend: (id: string, body: ExtendSubscriptionRequest) => change(client.post(schoolPath(id, "/subscription/extend"), { schema: subscriptionResultSchema, body })),
  }
}

export const subscriptionsApi = createSubscriptionsApi()
