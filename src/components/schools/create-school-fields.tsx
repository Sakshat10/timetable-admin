"use client"

import { Controller, type FieldErrors, type UseFormReturn } from "react-hook-form"
import { SelectField, TextInputField, type Option } from "@/components/forms/fields"
import type { CreateSchoolFormValues } from "@/lib/validations/platform-school"

// Field groups for the real Create School form. Field names are the backend's (schoolName, shortCode, ...), so a 400 from the backend lands on the right input.

const schoolTypeOptions: readonly Option[] = [
  { value: "PRIMARY", label: "Primary" },
  { value: "SECONDARY", label: "Secondary" },
  { value: "CUSTOM", label: "Other" },
]

// The only statuses the backend accepts when a school is created.
const subscriptionStatusOptions: readonly Option[] = [
  { value: "TRIAL", label: "Trial" },
  { value: "ACTIVE", label: "Active" },
]

type Form = UseFormReturn<CreateSchoolFormValues>

export function SchoolInfoFields({ form }: { form: Form }) {
  const errors: FieldErrors<CreateSchoolFormValues> = form.formState.errors
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <TextInputField id="create-school-name" label="School name" error={errors.schoolName?.message} registration={form.register("schoolName")} />
      </div>
      <TextInputField
        id="create-short-code"
        label="Short code"
        hint="Letters, numbers, hyphens and underscores, e.g. GREENFIELD-HS. It cannot be used by another school."
        error={errors.shortCode?.message}
        registration={form.register("shortCode")}
        uppercase
      />
      <Controller
        control={form.control}
        name="schoolType"
        render={({ field }) => (
          <SelectField id="create-school-type" label="School type" error={errors.schoolType?.message} value={field.value} onChange={field.onChange} options={schoolTypeOptions} placeholder="Select a type" />
        )}
      />
    </div>
  )
}

export function AdministratorFields({ form }: { form: Form }) {
  const errors: FieldErrors<CreateSchoolFormValues> = form.formState.errors
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextInputField id="create-admin-name" label="Administrator name" error={errors.adminName?.message} registration={form.register("adminName")} />
      <TextInputField
        id="create-admin-email"
        label="Administrator email"
        type="email"
        hint="Required. The administrator signs in to the school with the school's UUID and this email."
        error={errors.adminEmail?.message}
        registration={form.register("adminEmail")}
      />
    </div>
  )
}

export function SubscriptionFields({ form }: { form: Form }) {
  const errors: FieldErrors<CreateSchoolFormValues> = form.formState.errors
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextInputField
        id="create-plan"
        label="Plan"
        hint="A short plan identifier, e.g. starter. No pricing is defined yet."
        error={errors.subscriptionPlan?.message}
        registration={form.register("subscriptionPlan")}
      />
      <Controller
        control={form.control}
        name="subscriptionStatus"
        render={({ field }) => (
          <SelectField
            id="create-subscription-status"
            label="Subscription status"
            hint="Other statuses are reached later, not when a school is created."
            error={errors.subscriptionStatus?.message}
            value={field.value}
            onChange={field.onChange}
            options={subscriptionStatusOptions}
            placeholder="Select a status"
          />
        )}
      />
      <TextInputField id="create-start" label="Start date" type="date" error={errors.subscriptionStartDate?.message} registration={form.register("subscriptionStartDate")} />
      <TextInputField id="create-end" label="End date" type="date" hint="Access lasts through this day (UTC)." error={errors.subscriptionEndDate?.message} registration={form.register("subscriptionEndDate")} />
    </div>
  )
}
