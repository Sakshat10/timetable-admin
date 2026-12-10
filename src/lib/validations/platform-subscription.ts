import { z } from "zod"
import { SUBSCRIPTION_STATUSES, type SchoolSubscription } from "../api/schools.ts"
import { CREATE_SUBSCRIPTION_STATUSES, MAX_EXTENSION_DAYS, type CreateSubscriptionRequest, type ExtendSubscriptionRequest, type UpdateSubscriptionRequest } from "../api/subscriptions.ts"
import { addDaysUtc } from "../schools/dates.ts"
import { PLAN_PATTERN, isRealCalendarDate } from "./platform-school.ts"

// Validation for the subscription forms. It mirrors the backend's platform-subscription schemas rule for rule and uses the backend's own field names, so a 400 lands on
// the right input. The backend remains the authority; this only explains problems before a round trip. No price, payment or invoice field exists.

type Subscription = NonNullable<SchoolSubscription>

export const SUBSCRIPTION_FORM_FIELDS = ["plan", "status", "startDate", "endDate"] as const
export type SubscriptionFormField = (typeof SUBSCRIPTION_FORM_FIELDS)[number]
export const EXTEND_FORM_FIELDS = ["endDate", "days"] as const
export type ExtendFormField = (typeof EXTEND_FORM_FIELDS)[number]

export interface SubscriptionFormValues {
  plan: string
  status: (typeof SUBSCRIPTION_STATUSES)[number]
  startDate: string
  endDate: string
}

const calendarDate = (label: string) => z.string().trim().min(1, { error: `Choose the ${label}.`, abort: true }).refine(isRealCalendarDate, `The ${label} is not a real calendar date (YYYY-MM-DD).`)

const plan = z
  .string()
  .trim()
  .min(1, { error: "Enter a plan identifier.", abort: true })
  .refine((value) => PLAN_PATTERN.test(value), "Use a short identifier: letters, numbers, dots, hyphens or underscores, up to 50 characters.")

/**
 * `mode` "create": TRIAL or ACTIVE only, and the end date may not be before today (UTC), exactly as the backend refuses. "update": every status, and no past-date rule
 * (the backend allows a past end date on an update, for example to record an expiry). `todayUtc` is injected so the rule is testable.
 */
export const makeSubscriptionSchema = (mode: "create" | "update", todayUtc: string) =>
  z
    .object({
      plan,
      status: z.enum(mode === "create" ? CREATE_SUBSCRIPTION_STATUSES : SUBSCRIPTION_STATUSES, { error: mode === "create" ? "Choose Trial or Active." : "Choose a status." }),
      startDate: calendarDate("start date"),
      endDate: calendarDate("end date"),
    })
    .superRefine((values, ctx) => {
      if (!isRealCalendarDate(values.startDate) || !isRealCalendarDate(values.endDate)) return
      if (values.endDate < values.startDate) ctx.addIssue({ code: "custom", path: ["endDate"], message: "The end date must not be before the start date." })
      else if (mode === "create" && values.endDate < todayUtc) ctx.addIssue({ code: "custom", path: ["endDate"], message: "The end date is already in the past." })
    })

export const subscriptionValuesOf = (subscription: Subscription): SubscriptionFormValues => ({
  plan: subscription.plan,
  status: subscription.status,
  startDate: subscription.startDate,
  endDate: subscription.endDate,
})

export const toCreateSubscriptionRequest = (values: SubscriptionFormValues): CreateSubscriptionRequest => ({
  plan: values.plan.trim(),
  ...(values.status === "TRIAL" || values.status === "ACTIVE" ? { status: values.status } : {}),
  startDate: values.startDate.trim(),
  endDate: values.endDate.trim(),
})

/** The PATCH body: ONLY what differs from the stored subscription. An empty object means there is nothing to save (the backend would answer 409 NO_CHANGE). */
export function buildUpdateRequest(current: Subscription, values: SubscriptionFormValues): UpdateSubscriptionRequest {
  const request: UpdateSubscriptionRequest = {}
  if (values.plan.trim() !== current.plan) request.plan = values.plan.trim()
  if (values.status !== current.status) request.status = values.status
  if (values.startDate.trim() !== current.startDate) request.startDate = values.startDate.trim()
  if (values.endDate.trim() !== current.endDate) request.endDate = values.endDate.trim()
  return request
}

export interface FieldChange {
  field: SubscriptionFormField
  label: string
  from: string
  to: string
}

const FIELD_LABELS: Readonly<Record<SubscriptionFormField, string>> = { plan: "Plan", status: "Status", startDate: "Start date", endDate: "End date" }

/** The before/after list shown in the confirmation step, in a fixed order. Values are raw (the backend's own spelling); the caller formats dates for display. */
export function describeChanges(current: Subscription, request: UpdateSubscriptionRequest): FieldChange[] {
  return SUBSCRIPTION_FORM_FIELDS.flatMap((field) => {
    const to = request[field]
    return to === undefined ? [] : [{ field, label: FIELD_LABELS[field], from: current[field], to }]
  })
}

// ---- extending ---------------------------------------------------------------------------------------------------------------------------------------------

export type ExtendMode = "date" | "days"

export interface ExtendFormValues {
  mode: ExtendMode
  /** YYYY-MM-DD, used when mode is "date". */
  endDate: string
  /** Whole days as typed, used when mode is "days". */
  days: string
}

/** `currentEnd` is the stored end date: an extension must move it LATER (the backend answers 400 otherwise), and days are counted from it, not from today. */
export const makeExtendSchema = (currentEnd: string) =>
  z
    .object({ mode: z.enum(["date", "days"]), endDate: z.string(), days: z.string() })
    .superRefine((values, ctx) => {
      if (values.mode === "date") {
        const date = values.endDate.trim()
        if (date === "") ctx.addIssue({ code: "custom", path: ["endDate"], message: "Choose the new end date." })
        else if (!isRealCalendarDate(date)) ctx.addIssue({ code: "custom", path: ["endDate"], message: "The new end date is not a real calendar date (YYYY-MM-DD)." })
        else if (date <= currentEnd) ctx.addIssue({ code: "custom", path: ["endDate"], message: `The new end date must be later than the current end date (${currentEnd}).` })
        return
      }
      const text = values.days.trim()
      if (!/^\d+$/.test(text)) ctx.addIssue({ code: "custom", path: ["days"], message: "Enter a whole number of days." })
      else if (Number(text) < 1) ctx.addIssue({ code: "custom", path: ["days"], message: "Days must be at least 1." })
      else if (Number(text) > MAX_EXTENSION_DAYS) ctx.addIssue({ code: "custom", path: ["days"], message: `Days must not exceed ${MAX_EXTENSION_DAYS}.` })
    })

/** Exactly one of `endDate` or `days`, as the backend requires. Call only with values that passed `makeExtendSchema`. */
export const toExtendRequest = (values: ExtendFormValues): ExtendSubscriptionRequest =>
  values.mode === "date" ? { endDate: values.endDate.trim() } : { days: Number(values.days.trim()) }

/** The end date the extension will produce, for the confirmation step (days are added to the CURRENT end date, in UTC). */
export const extendedEndDate = (currentEnd: string, values: ExtendFormValues): string => (values.mode === "date" ? values.endDate.trim() : addDaysUtc(currentEnd, Number(values.days.trim())))

// ---- backend errors ----------------------------------------------------------------------------------------------------------------------------------------

export interface SplitErrors<F extends string> {
  /** First message for each field of the form. */
  fields: Partial<Record<F, string>>
  /** Messages the backend attached to no field (for example "Provide exactly one of endDate or days"). */
  general: string | undefined
}

/** Backend field errors (`errors: { endDate: ["..."], "": ["..."] }`) split into those that belong to an input and the rest. */
export function splitBackendErrors<F extends string>(fieldErrors: Record<string, string[]>, formFields: readonly F[]): SplitErrors<F> {
  const fields: Partial<Record<F, string>> = {}
  for (const field of formFields) {
    const message = fieldErrors[field]?.[0]
    if (message !== undefined) fields[field] = message
  }
  const known = new Set<string>(formFields)
  const other = Object.entries(fieldErrors).flatMap(([key, messages]) => (known.has(key) ? [] : messages))
  return { fields, general: other.length > 0 ? other.join(" ") : undefined }
}
