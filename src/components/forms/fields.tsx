"use client"

import type { UseFormRegisterReturn } from "react-hook-form"
import { Field, describedBy } from "@/components/forms/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

export interface Option {
  value: string
  label: string
}

export function TextInputField({
  id,
  label,
  error,
  hint,
  registration,
  type = "text",
  placeholder,
  autoComplete = "off",
  uppercase = false,
}: {
  id: string
  label: string
  error?: string
  hint?: string
  registration: UseFormRegisterReturn
  type?: "text" | "email" | "date"
  placeholder?: string
  autoComplete?: string
  /** Force uppercase as the user types (for codes). */
  uppercase?: boolean
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <Input
        id={id}
        type={type}
        placeholder={placeholder}
        autoComplete={autoComplete}
        aria-invalid={!!error}
        aria-describedby={describedBy(id, error, hint)}
        {...registration}
        onChange={(event) => {
          if (uppercase) event.target.value = event.target.value.toUpperCase()
          return registration.onChange(event)
        }}
      />
    </Field>
  )
}

export function SelectField({
  id,
  label,
  error,
  hint,
  value,
  onChange,
  options,
  placeholder = "Select",
}: {
  id: string
  label: string
  error?: string
  hint?: string
  value: string | undefined
  onChange: (value: string) => void
  options: readonly Option[]
  placeholder?: string
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <Select value={value ?? ""} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full" aria-invalid={!!error} aria-describedby={describedBy(id, error, hint)}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}
