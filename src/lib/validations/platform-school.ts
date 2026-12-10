import { z } from "zod"
import { CREATABLE_SUBSCRIPTION_STATUSES, SCHOOL_TYPES, type CreateSchoolRequest } from "../api/schools.ts"

// The Create School form's validation. It mirrors the backend's `createPlatformSchoolSchema` (src/modules/platform-school/platform-school.schema.ts) field for field,
// and the form uses the backend's own field names, so a 400 from the backend lands on the right input. The backend stays the authority: this only saves a round trip
// and explains problems early. (The old mock form's plan list, optional e-mail and statuses the backend refuses at creation are gone.)

/** Same rule as the backend's PLAN: a short identifier, not a priced product (no pricing exists yet). */
export const PLAN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,49}$/
const SHORT_CODE_PATTERN = /^[A-Z0-9_-]+$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** A date that exists: 2026-02-30 is refused, as the backend does. */
export const isRealCalendarDate = (value: string): boolean => ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

const calendarDate = (label: string) => z.string().trim().min(1, { error: `Choose the ${label}.`, abort: true }).refine(isRealCalendarDate, `The ${label} is not a real calendar date (YYYY-MM-DD).`)

/** The field names the backend can report an error against in a create request. */
export const CREATE_SCHOOL_FIELDS = [
  "schoolName",
  "shortCode",
  "schoolType",
  "adminName",
  "adminEmail",
  "subscriptionPlan",
  "subscriptionStatus",
  "subscriptionStartDate",
  "subscriptionEndDate",
] as const
export type CreateSchoolField = (typeof CREATE_SCHOOL_FIELDS)[number]

/** `todayUtc` (YYYY-MM-DD) is injected so the rule is testable: the backend refuses an end date before today in UTC. */
export const makeCreateSchoolSchema = (todayUtc: string) =>
  z
    .object({
      schoolName: z.string().trim().min(1, "School name is required.").max(200, "School name must not exceed 200 characters."),
      // The backend upper-cases before checking; the form does too, so lower-case input is fine.
      shortCode: z
        .string()
        .trim()
        .min(1, { error: "Enter a short code.", abort: true })
        .max(50, "Short code must not exceed 50 characters.")
        .refine((value) => SHORT_CODE_PATTERN.test(value.toUpperCase()), "Use letters, numbers, hyphens and underscores only."),
      schoolType: z.enum(SCHOOL_TYPES, { error: "Select a school type." }),
      adminName: z.string().trim().min(1, "Administrator name is required.").max(200, "Administrator name must not exceed 200 characters."),
      // Required: school administrators sign in with the school id and this e-mail, so a school without one could not be used.
      adminEmail: z
        .string()
        .trim()
        .min(1, { error: "Administrator email is required.", abort: true })
        .max(254, "Email is too long.")
        .refine((value) => z.email().safeParse(value).success, "Enter a valid email address."),
      subscriptionPlan: z
        .string()
        .trim()
        .min(1, { error: "Enter a plan identifier.", abort: true })
        .refine((value) => PLAN_PATTERN.test(value), "Use a short identifier: letters, numbers, dots, hyphens or underscores, up to 50 characters."),
      // Only what the backend accepts at creation; EXPIRED, CANCELLED and SUSPENDED are reached later.
      subscriptionStatus: z.enum(CREATABLE_SUBSCRIPTION_STATUSES, { error: "Choose Trial or Active." }),
      subscriptionStartDate: calendarDate("start date"),
      subscriptionEndDate: calendarDate("end date"),
    })
    .superRefine((values, ctx) => {
      const { subscriptionStartDate: start, subscriptionEndDate: end } = values
      if (!isRealCalendarDate(start) || !isRealCalendarDate(end)) return
      if (end < start) ctx.addIssue({ code: "custom", path: ["subscriptionEndDate"], message: "The end date must not be before the start date." })
      else if (end < todayUtc) ctx.addIssue({ code: "custom", path: ["subscriptionEndDate"], message: "The end date is already in the past." })
    })

export type CreateSchoolFormValues = z.infer<ReturnType<typeof makeCreateSchoolSchema>>

/** The request body, exactly the backend's field names, with the same normalisation the backend applies (trim, upper-case code, lower-case e-mail). */
export function toCreateSchoolRequest(values: CreateSchoolFormValues): CreateSchoolRequest {
  return {
    schoolName: values.schoolName.trim(),
    shortCode: values.shortCode.trim().toUpperCase(),
    schoolType: values.schoolType,
    adminName: values.adminName.trim(),
    adminEmail: values.adminEmail.trim().toLowerCase(),
    subscriptionPlan: values.subscriptionPlan.trim(),
    subscriptionStatus: values.subscriptionStatus,
    subscriptionStartDate: values.subscriptionStartDate.trim(),
    subscriptionEndDate: values.subscriptionEndDate.trim(),
  }
}

/** Backend field errors (`errors: { shortCode: ["..."] }`) that belong to a field of this form, first message each. Anything else is not attached to an input. */
export function backendFieldErrors(fieldErrors: Record<string, string[]>): Partial<Record<CreateSchoolField, string>> {
  const out: Partial<Record<CreateSchoolField, string>> = {}
  for (const field of CREATE_SCHOOL_FIELDS) {
    const message = fieldErrors[field]?.[0]
    if (message !== undefined) out[field] = message
  }
  return out
}
