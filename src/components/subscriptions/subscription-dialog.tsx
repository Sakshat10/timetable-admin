"use client"

import { useMemo, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ArrowRight, LoaderCircle } from "lucide-react"
import { toast } from "sonner"
import { Field, describedBy } from "@/components/forms/field"
import { SelectField } from "@/components/forms/fields"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ApiError } from "@/lib/api/client"
import { SUBSCRIPTION_STATUSES, type SchoolSubscription } from "@/lib/api/schools"
import { CREATE_SUBSCRIPTION_STATUSES, subscriptionsApi, type SubscriptionChange } from "@/lib/api/subscriptions"
import { addDaysUtc, todayUtcIso } from "@/lib/schools/dates"
import { accessCodeExplanation, describeApiError } from "@/lib/schools/labels"
import { errorCodeOf, isNoChange, subscriptionAccessNotice, subscriptionExistsNotice, subscriptionMissingNotice, subscriptionNoChangeNotice } from "@/lib/schools/notices"
import { AFTER_SCHOOL_CHANGE, invalidateOwnerData } from "@/lib/schools/query"
import { formatDate } from "@/lib/utils/format"
import {
  EXTEND_FORM_FIELDS,
  SUBSCRIPTION_FORM_FIELDS,
  buildUpdateRequest,
  describeChanges,
  extendedEndDate,
  makeExtendSchema,
  makeSubscriptionSchema,
  splitBackendErrors,
  subscriptionValuesOf,
  toCreateSubscriptionRequest,
  toExtendRequest,
  type ExtendFormField,
  type ExtendFormValues,
  type SubscriptionFormField,
  type SubscriptionFormValues,
} from "@/lib/validations/platform-subscription"

export type SubscriptionDialogMode = "create" | "update" | "extend"

type Current = NonNullable<SchoolSubscription>

const statusOptions = (statuses: readonly string[]) => statuses.map((value) => ({ value, label: value.charAt(0) + value.slice(1).toLowerCase() }))

const TITLES: Record<SubscriptionDialogMode, string> = { create: "Create subscription", update: "Update subscription", extend: "Extend subscription" }

/**
 * Create, update or extend a school's subscription: edit, then a review step that says exactly what will change, then the real request. Nothing is changed locally:
 * the page shows whatever the backend returns when the data is fetched again. The dialog stays open (and shows the backend's message on the right field) when the
 * backend refuses; it closes on success, or on a 409 NO_CHANGE / SUBSCRIPTION_EXISTS / SUBSCRIPTION_NOT_FOUND after refreshing the data (the page was out of date).
 */
export function SubscriptionDialog({
  school,
  subscription,
  mode,
  open,
  onOpenChange,
}: {
  school: { id: string; name: string }
  subscription: SchoolSubscription
  mode: SubscriptionDialogMode
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  // Computed when the dialog opens (it is mounted only while open), never during prerender.
  const [today] = useState(() => todayUtcIso())
  const current: Current | null = subscription
  const [step, setStep] = useState<"edit" | "review">("edit")
  const [values, setValues] = useState<SubscriptionFormValues>(() =>
    current ? subscriptionValuesOf(current) : { plan: "", status: "TRIAL", startDate: today, endDate: addDaysUtc(today, 14) }
  )
  const [extend, setExtend] = useState<ExtendFormValues>({ mode: "days", endDate: "", days: "30" })
  const [errors, setErrors] = useState<Partial<Record<SubscriptionFormField | ExtendFormField, string>>>({})
  const [general, setGeneral] = useState<string | null>(null)

  const subscriptionSchema = useMemo(() => makeSubscriptionSchema(mode === "create" ? "create" : "update", today), [mode, today])
  const extendSchema = useMemo(() => makeExtendSchema(current?.endDate ?? ""), [current?.endDate])
  const updateRequest = mode === "update" && current ? buildUpdateRequest(current, values) : {}
  const changes = mode === "update" && current ? describeChanges(current, updateRequest) : []

  const mutation = useMutation<SubscriptionChange, unknown>({
    mutationFn: () => {
      if (mode === "create") return subscriptionsApi.create(school.id, toCreateSubscriptionRequest(values))
      if (mode === "update") return subscriptionsApi.update(school.id, updateRequest)
      return subscriptionsApi.extend(school.id, toExtendRequest(extend))
    },
    onSuccess: ({ message, result }) => {
      void invalidateOwnerData(queryClient, AFTER_SCHOOL_CHANGE)
      const refused = subscriptionAccessNotice(result.access.allowed, accessCodeExplanation(result.access.code))
      if (refused) toast.warning(message, { description: refused })
      else toast.success(message)
      onOpenChange(false)
    },
    onError: (error) => {
      const stale = isNoChange(error) ? subscriptionNoChangeNotice() : errorCodeOf(error) === "SUBSCRIPTION_EXISTS" ? subscriptionExistsNotice() : errorCodeOf(error) === "SUBSCRIPTION_NOT_FOUND" ? subscriptionMissingNotice() : null
      if (stale) {
        void invalidateOwnerData(queryClient, AFTER_SCHOOL_CHANGE)
        toast.info(stale.title, { description: stale.description })
        onOpenChange(false)
        return
      }
      if (error instanceof ApiError && error.kind === "validation") {
        // Put each backend message on its own input, and go back to the form so it can be fixed.
        const fields = mode === "extend" ? EXTEND_FORM_FIELDS : SUBSCRIPTION_FORM_FIELDS
        const split = splitBackendErrors<string>(error.fieldErrors, fields)
        setErrors(split.fields as typeof errors)
        setGeneral(split.general ?? (Object.keys(split.fields).length === 0 ? error.message : null))
        setStep("edit")
      }
      // every other refusal is shown in the review step, below
    },
  })

  const busy = mutation.isPending
  const failure = mutation.isError && !(mutation.error instanceof ApiError && mutation.error.kind === "validation") && !isNoChange(mutation.error) ? describeApiError(mutation.error, `${mode} the subscription`) : null

  function review() {
    setGeneral(null)
    mutation.reset()
    if (mode === "extend") {
      const parsed = extendSchema.safeParse(extend)
      if (!parsed.success) {
        setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]).reverse()))
        return
      }
    } else {
      const parsed = subscriptionSchema.safeParse(values)
      if (!parsed.success) {
        setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]).reverse()))
        return
      }
      if (mode === "update" && changes.length === 0) {
        setErrors({})
        setGeneral("Nothing has changed. Edit at least one field, or cancel.")
        return
      }
    }
    setErrors({})
    setStep("review")
  }

  const set = <K extends keyof SubscriptionFormValues>(key: K, value: SubscriptionFormValues[K]) => {
    setValues((previous) => ({ ...previous, [key]: value }))
    setErrors((previous) => ({ ...previous, [key]: undefined }))
    setGeneral(null)
  }
  const setExt = <K extends keyof ExtendFormValues>(key: K, value: ExtendFormValues[K]) => {
    setExtend((previous) => ({ ...previous, [key]: value }))
    setErrors((previous) => ({ ...previous, endDate: undefined, days: undefined }))
    setGeneral(null)
  }

  const textField = (id: SubscriptionFormField, label: string, type: "text" | "date", hint?: string) => (
    <Field id={`sub-${id}`} label={label} error={errors[id]} hint={hint}>
      <Input
        id={`sub-${id}`}
        type={type}
        value={values[id]}
        onChange={(event) => set(id, event.target.value as never)}
        autoComplete="off"
        aria-invalid={!!errors[id]}
        aria-describedby={describedBy(`sub-${id}`, errors[id], hint)}
      />
    </Field>
  )

  const newEnd = mode === "extend" && current && step === "review" ? extendedEndDate(current.endDate, extend) : null

  return (
    <Dialog open={open} onOpenChange={(next) => (busy && !next ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{TITLES[mode]}</DialogTitle>
          <DialogDescription>
            {step === "review"
              ? `Review the change for ${school.name}, then confirm.`
              : mode === "create"
                ? `${school.name} has no subscription. This sets its plan and access period.`
                : mode === "extend"
                  ? `Move the end date of ${school.name}'s subscription later. Extending changes the end date only: the status stays as it is.`
                  : `Change the plan, status or dates of ${school.name}'s subscription.`}
          </DialogDescription>
        </DialogHeader>

        {step === "edit" ? (
          <form
            noValidate
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              review()
            }}
          >
            {mode === "extend" && current ? (
              <>
                <p className="rounded-lg border bg-muted/40 p-3 text-sm">
                  Current end date: <span className="font-medium">{formatDate(current.endDate)}</span> ({current.endDate}). Status: <span className="font-medium">{current.status.toLowerCase()}</span>.
                </p>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Extend by</legend>
                  <div className="flex gap-4 text-sm">
                    {(["days", "date"] as const).map((option) => (
                      <label key={option} className="flex items-center gap-2">
                        <input type="radio" name="extend-mode" checked={extend.mode === option} onChange={() => setExt("mode", option)} className="size-4 accent-primary" />
                        {option === "days" ? "A number of days" : "A new end date"}
                      </label>
                    ))}
                  </div>
                </fieldset>
                {extend.mode === "days" ? (
                  <Field id="ext-days" label="Days to add" error={errors.days} hint="Counted from the current end date, not from today. 1 to 3660.">
                    <Input id="ext-days" inputMode="numeric" value={extend.days} onChange={(event) => setExt("days", event.target.value)} aria-invalid={!!errors.days} aria-describedby={describedBy("ext-days", errors.days, "x")} />
                  </Field>
                ) : (
                  <Field id="ext-date" label="New end date" error={errors.endDate} hint="Must be later than the current end date.">
                    <Input id="ext-date" type="date" value={extend.endDate} onChange={(event) => setExt("endDate", event.target.value)} aria-invalid={!!errors.endDate} aria-describedby={describedBy("ext-date", errors.endDate, "x")} />
                  </Field>
                )}
              </>
            ) : (
              <>
                {textField("plan", "Plan", "text", "A short identifier such as starter or growth. It is not a price.")}
                <SelectField
                  id="sub-status"
                  label="Status"
                  error={errors.status}
                  value={values.status}
                  onChange={(value) => set("status", value as SubscriptionFormValues["status"])}
                  options={statusOptions(mode === "create" ? CREATE_SUBSCRIPTION_STATUSES : SUBSCRIPTION_STATUSES)}
                />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {textField("startDate", "Start date", "date")}
                  {textField("endDate", "End date", "date")}
                </div>
              </>
            )}
            {general ? (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                {general}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit">
                Review change <ArrowRight data-icon="inline-end" />
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-4">
            <dl className="divide-y rounded-lg border text-sm">
              {mode === "create" ? (
                [
                  ["Plan", values.plan.trim()],
                  ["Status", values.status.charAt(0) + values.status.slice(1).toLowerCase()],
                  ["Start date", formatDate(values.startDate)],
                  ["End date", formatDate(values.endDate)],
                ].map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4 p-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-medium">{value}</dd>
                  </div>
                ))
              ) : mode === "update" ? (
                changes.map((change) => (
                  <div key={change.field} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3">
                    <dt className="text-muted-foreground">{change.label}</dt>
                    <dd className="flex items-center gap-2 font-medium">
                      <span className="text-muted-foreground line-through">{change.field.endsWith("Date") ? formatDate(change.from) : change.from}</span>
                      <ArrowRight className="size-3.5" aria-label="changes to" />
                      <span>{change.field.endsWith("Date") ? formatDate(change.to) : change.to}</span>
                    </dd>
                  </div>
                ))
              ) : current && newEnd ? (
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3">
                  <dt className="text-muted-foreground">End date</dt>
                  <dd className="flex items-center gap-2 font-medium">
                    <span className="text-muted-foreground line-through">{formatDate(current.endDate)}</span>
                    <ArrowRight className="size-3.5" aria-label="changes to" />
                    <span>{formatDate(newEnd)}</span>
                  </dd>
                </div>
              ) : null}
            </dl>
            <p className="text-xs text-muted-foreground">
              {mode === "extend" && current && current.status !== "ACTIVE" && current.status !== "TRIAL"
                ? `This subscription is ${current.status.toLowerCase()}. Extending does not change its status; use Update subscription to change it. `
                : ""}
              A subscription is separate from the school account: this does not suspend or reactivate the school.
            </p>
            {failure ? (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                <span className="font-medium">{failure.title}.</span> {failure.detail}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => { mutation.reset(); setStep("edit") }} disabled={busy}>
                Back
              </Button>
              <Button type="button" onClick={() => mutation.mutate()} disabled={busy}>
                {busy ? <LoaderCircle className="animate-spin" data-icon="inline-start" aria-hidden="true" /> : null}
                {busy ? "Saving…" : mode === "create" ? "Create subscription" : mode === "extend" ? "Extend subscription" : "Save changes"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
