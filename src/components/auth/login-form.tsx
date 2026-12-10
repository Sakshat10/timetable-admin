"use client"

import { Suspense, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Eye, EyeOff, Info, LoaderCircle, TriangleAlert } from "lucide-react"
import { Field, describedBy } from "@/components/forms/field"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ApiError } from "@/lib/api/client"
import { describeLoginFailure, loginOwner } from "@/lib/api/auth"
import { loginNotice } from "@/lib/auth/login-notice"
import { loginSchema, type LoginValues } from "@/lib/validations/auth"

const PASSWORD_RESET_HINT = "Forgot your password? Reset is not available in this console; contact the platform administrator."

function SessionNotice() {
  const message = loginNotice(useSearchParams())
  if (message === null) return null
  return (
    <div role="status" className="flex items-start gap-2 rounded-lg border bg-info p-3 text-xs text-info-foreground">
      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <p>{message}</p>
    </div>
  )
}

export function LoginForm() {
  const router = useRouter()
  const [showPassword, setShowPassword] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    setError,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  })

  async function onSubmit(values: LoginValues) {
    setFormError(null)
    try {
      await loginOwner({ email: values.email, password: values.password })
    } catch (error) {
      if (error instanceof ApiError && error.kind === "validation") {
        // Backend field errors (for example an e-mail it rejects) next to the field they belong to.
        let placed = false
        for (const field of ["email", "password"] as const) {
          const message = error.fieldErrors[field]?.[0]
          if (message) {
            setError(field, { message })
            placed = true
          }
        }
        if (!placed) setFormError(error.message)
      } else {
        setFormError(describeLoginFailure(error))
      }
      // A failed attempt never leaves the password in the form.
      resetField("password")
      return
    }
    // The session cookie is already set by the response (HttpOnly: nothing to store here). A fresh navigation makes the server render with it.
    router.replace("/overview")
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5" aria-busy={isSubmitting}>
      <Suspense fallback={null}>
        <SessionNotice />
      </Suspense>

      {formError ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>{formError}</p>
        </div>
      ) : null}

      <Field id="email" label="Email" error={errors.email?.message}>
        <Input
          id="email"
          type="email"
          autoComplete="username"
          placeholder="you@company.com"
          className="h-10"
          disabled={isSubmitting}
          aria-invalid={!!errors.email}
          aria-describedby={describedBy("email", errors.email?.message)}
          {...register("email")}
        />
      </Field>

      <Field id="password" label="Password" error={errors.password?.message} hint={PASSWORD_RESET_HINT}>
        <div className="relative">
          <Input
            id="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            className="h-10 pr-10"
            disabled={isSubmitting}
            aria-invalid={!!errors.password}
            aria-describedby={describedBy("password", errors.password?.message, PASSWORD_RESET_HINT)}
            {...register("password")}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="absolute top-1/2 right-1.5 -translate-y-1/2"
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-pressed={showPassword}
            onClick={() => setShowPassword((visible) => !visible)}
          >
            {showPassword ? <EyeOff /> : <Eye />}
          </Button>
        </div>
      </Field>

      <Button type="submit" size="lg" className="h-10 w-full" disabled={isSubmitting}>
        {isSubmitting ? (
          <>
            <LoaderCircle className="animate-spin" aria-hidden="true" /> Signing in…
          </>
        ) : (
          "Sign in"
        )}
      </Button>
    </form>
  )
}
