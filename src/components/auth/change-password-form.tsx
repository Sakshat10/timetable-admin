"use client"

import { useRef, useState } from "react"
import { useForm, type UseFormRegisterReturn } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQueryClient } from "@tanstack/react-query"
import { CircleCheck, Eye, EyeOff, LoaderCircle, TriangleAlert } from "lucide-react"
import { Field, describedBy } from "@/components/forms/field"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { changeOwnerPassword, checkPasswordChangeOutcome, classifyPasswordChangeFailure, getOwnerMe } from "@/lib/api/auth"
import { LOGIN_PATH_PASSWORD_CHANGE_UNKNOWN, LOGIN_PATH_PASSWORD_CHANGED, LOGIN_PATH_SESSION_ENDED } from "@/lib/auth/login-notice"
import { changePasswordSchema, type ChangePasswordValues } from "@/lib/validations/auth"

const NEW_PASSWORD_HINT = "At least 12 characters, with an uppercase letter, a lowercase letter and a number."

type Phase =
  | "editing"
  /** The backend confirmed the change. The form stays locked while the browser leaves for the sign-in page. */
  | "done"
  /** The outcome is unknown. The form stays locked (a second request could be refused, or worse, applied twice) until the owner checks. */
  | "uncertain"
  | "checking"

function PasswordField({
  id,
  label,
  error,
  hint,
  autoComplete,
  disabled,
  registration,
}: {
  id: string
  label: string
  error: string | undefined
  hint?: string
  autoComplete: string
  disabled: boolean
  registration: UseFormRegisterReturn
}) {
  const [visible, setVisible] = useState(false)
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <div className="relative">
        <Input
          id={id}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          className="h-10 pr-10"
          disabled={disabled}
          aria-invalid={!!error}
          aria-describedby={describedBy(id, error, hint)}
          {...registration}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="absolute top-1/2 right-1.5 -translate-y-1/2"
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={visible}
          onClick={() => setVisible((value) => !value)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </Button>
      </div>
    </Field>
  )
}

/**
 * Change the owner password: the forced change for a recovered owner (`forced`) and the voluntary one in Settings. The backend (POST /api/platform/auth/change-password)
 * verifies the current password, applies the owner policy, and on success revokes EVERY session of the owner, this one included, and clears the cookie. So success
 * never continues in the portal: the owner is sent to the sign-in page to sign in with the new password.
 *
 * Passwords live only in the form while it is open: never in a URL, a toast, the query cache, storage or a log.
 */
export function ChangePasswordForm({ forced }: { forced: boolean }) {
  const queryClient = useQueryClient()
  const [phase, setPhase] = useState<Phase>("editing")
  const [formError, setFormError] = useState<string | null>(null)
  const [checkMessage, setCheckMessage] = useState<string | null>(null)
  // A second submit (double click, Enter held down) must never send a second request while one is in flight: the backend counts every one against a 5 per 15 minutes limit.
  const inFlight = useRef(false)
  const {
    register,
    handleSubmit,
    setError,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" },
  })

  const locked = isSubmitting || phase !== "editing"

  function leave(path: string) {
    // Everything held in memory for the ended session goes, then a full page load.
    queryClient.clear()
    window.location.assign(path)
  }

  async function onSubmit(values: ChangePasswordValues) {
    if (inFlight.current) return
    inFlight.current = true
    setFormError(null)
    try {
      await changeOwnerPassword({ currentPassword: values.currentPassword, newPassword: values.newPassword })
    } catch (error) {
      const failure = classifyPasswordChangeFailure(error)
      switch (failure.type) {
        case "fields":
          if (failure.currentPassword) setError("currentPassword", { message: failure.currentPassword })
          if (failure.newPassword) setError("newPassword", { message: failure.newPassword })
          if (failure.message) setFormError(failure.message)
          // A refused attempt never leaves the current password in the form.
          resetField("currentPassword", { keepError: true })
          break
        case "rate-limited":
        case "refused":
          setFormError(failure.message)
          break
        case "session-ended":
          leave(LOGIN_PATH_SESSION_ENDED)
          break
        case "changed-elsewhere":
          leave(LOGIN_PATH_PASSWORD_CHANGED)
          break
        case "uncertain":
          setPhase("uncertain")
          break
      }
      inFlight.current = false
      return
    }
    // The backend confirmed it. Its answer cleared the owner cookie; whatever this page still holds is for a session that no longer exists.
    setPhase("done")
    leave(LOGIN_PATH_PASSWORD_CHANGED)
  }

  async function checkOutcome() {
    setPhase("checking")
    setCheckMessage(null)
    const outcome = await checkPasswordChangeOutcome(getOwnerMe)
    if (outcome === "session-ended") {
      leave(LOGIN_PATH_PASSWORD_CHANGE_UNKNOWN)
      return
    }
    if (outcome === "unchanged") {
      // A successful change revokes every session, so a session that still works proves the change was not applied.
      resetField("currentPassword")
      setFormError("Your password was not changed: your session is still active. Enter your current password and try again.")
      inFlight.current = false
      setPhase("editing")
      return
    }
    setCheckMessage("Still could not reach the server. Check your connection and try again.")
    setPhase("uncertain")
  }

  return (
    <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} noValidate className="space-y-5" aria-busy={isSubmitting || phase === "checking"}>
      {forced ? (
        <div role="note" className="flex items-start gap-2 rounded-lg border bg-info p-3 text-xs text-info-foreground">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <p>You are signed in with a temporary password. Choose a new password to continue; nothing else in the console is available until you do.</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Changing your password signs you out on every device, including this one. You will sign in again with the new password.</p>
      )}

      {formError ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>{formError}</p>
        </div>
      ) : null}

      {phase === "uncertain" || phase === "checking" ? (
        <div role="alert" className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
          <div className="flex items-start gap-2 text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>We could not confirm whether your password was changed. Do not submit again until you have checked.</p>
          </div>
          {checkMessage ? <p className="text-xs text-muted-foreground">{checkMessage}</p> : null}
          <Button type="button" variant="outline" size="sm" onClick={() => void checkOutcome()} disabled={phase === "checking"}>
            {phase === "checking" ? (
              <>
                <LoaderCircle className="animate-spin" aria-hidden="true" /> Checking…
              </>
            ) : (
              "Check whether it changed"
            )}
          </Button>
        </div>
      ) : null}

      {phase === "done" ? (
        <div role="status" className="flex items-start gap-2 rounded-lg border bg-success p-3 text-sm text-success-foreground">
          <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>Password changed. Taking you to the sign-in page…</p>
        </div>
      ) : null}

      <PasswordField
        id="currentPassword"
        label={forced ? "Temporary password" : "Current password"}
        error={errors.currentPassword?.message}
        autoComplete="current-password"
        disabled={locked}
        registration={register("currentPassword")}
      />
      <PasswordField
        id="newPassword"
        label="New password"
        error={errors.newPassword?.message}
        hint={NEW_PASSWORD_HINT}
        autoComplete="new-password"
        disabled={locked}
        registration={register("newPassword")}
      />
      <PasswordField
        id="confirmPassword"
        label="Confirm new password"
        error={errors.confirmPassword?.message}
        autoComplete="new-password"
        disabled={locked}
        registration={register("confirmPassword")}
      />

      <Button type="submit" size="lg" className="h-10 w-full sm:w-auto" disabled={locked}>
        {isSubmitting ? (
          <>
            <LoaderCircle className="animate-spin" aria-hidden="true" /> Changing password…
          </>
        ) : (
          "Change password"
        )}
      </Button>
    </form>
  )
}
