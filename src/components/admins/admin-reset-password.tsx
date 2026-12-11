"use client"

import { useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Eye, EyeOff, LoaderCircle, ShieldAlert } from "lucide-react"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { CopyButton } from "@/components/shared/copy-button"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { schoolAdminsApi, type AdminPasswordReset } from "@/lib/api/school-admins"
import { adminDisplayName, describeApiError, type ErrorDescription } from "@/lib/schools/labels"
import { passwordResetSummary } from "@/lib/schools/notices"
import { AFTER_ADMIN_CHANGE, invalidateOwnerData } from "@/lib/schools/query"

/**
 * Reset an administrator's password: confirm, then the real POST .../reset-password, then a one-time result screen.
 *
 * The temporary password is the one secret here. It exists only in `result`, this component's state. The reset is a plain awaited request, NOT a React Query query or
 * mutation, so no cache entry is made; the password is not put in storage, a URL, a toast or a log; it is shown only on request (Show) and copied only by an explicit
 * click; and it is dropped when the dialog is closed or this component unmounts. The backend does not store it either, so it cannot be shown again.
 */
export function AdminResetPassword({ school, admin, onClose }: { school: { id: string; name: string }; admin: { id: string; name: string | null; email: string }; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [result, setResult] = useState<AdminPasswordReset | null>(null)
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<ErrorDescription | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  // A double click must not send a second reset (each one issues a different password and signs the administrator out again).
  const inFlight = useRef(false)

  // The password is shown once: warn before the tab is closed or reloaded while it is on screen. Leaving the page clears the state.
  useEffect(() => {
    if (!result) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [result])
  useEffect(() => () => setResult(null), [])

  async function reset() {
    if (inFlight.current) return
    inFlight.current = true
    setWorking(true)
    setProblem(null)
    try {
      setResult(await schoolAdminsApi.resetPassword(school.id, admin.id))
      void invalidateOwnerData(queryClient, AFTER_ADMIN_CHANGE)
    } catch (error) {
      setProblem(describeApiError(error, "reset the password"))
    } finally {
      inFlight.current = false
      setWorking(false)
    }
  }

  if (result) {
    const lines = [`Administrator: ${result.adminName ?? result.adminEmail}`, `Email: ${result.adminEmail}`, `School ID (UUID): ${result.schoolId}`, `Temporary password: ${result.temporaryPassword}`].join("\n")
    return (
      <>
        <Dialog open onOpenChange={(open) => !open && setConfirmClose(true)}>
          <DialogContent className="sm:max-w-lg" onInteractOutside={(event) => event.preventDefault()}>
            <DialogHeader>
              <DialogTitle>New temporary password for {result.adminName ?? result.adminEmail}</DialogTitle>
              <DialogDescription>{result.adminEmail}</DialogDescription>
            </DialogHeader>
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-warning-foreground/30 bg-warning p-3 text-sm text-warning-foreground">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-medium">This password is shown only once and cannot be recovered from this console.</p>
                <p>Copy it now and share it with the administrator securely, not in a public channel.{result.mustChangePassword ? " They must change it the first time they sign in." : ""}</p>
              </div>
            </div>
            <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">Temporary password</p>
                <code className="block break-all font-mono text-sm" translate="no">
                  {showPassword ? result.temporaryPassword : "•".repeat(Math.min(result.temporaryPassword.length, 24))}
                </code>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setShowPassword((shown) => !shown)} aria-pressed={showPassword}>
                  {showPassword ? <EyeOff data-icon="inline-start" /> : <Eye data-icon="inline-start" />}
                  {showPassword ? "Hide" : "Show"}
                </Button>
                <CopyButton value={result.temporaryPassword} label="Temporary password">
                  Copy
                </CopyButton>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">{passwordResetSummary(result.devicesSignedOut, result.isActive)}</p>
            <DialogFooter className="sm:justify-between">
              <CopyButton value={lines} label="Credentials" variant="secondary" size="default">
                Copy all details
              </CopyButton>
              <Button type="button" onClick={() => setConfirmClose(true)}>
                Done
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <ConfirmDialog
          open={confirmClose}
          onOpenChange={setConfirmClose}
          title="Close this screen?"
          description="The temporary password cannot be shown again. Make sure you have copied it and shared it securely."
          confirmLabel="Close screen"
          onConfirm={onClose}
        />
      </>
    )
  }

  return (
    <Dialog open onOpenChange={(open) => (working && !open ? undefined : !open && onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reset password for {adminDisplayName(admin)}?</DialogTitle>
          <DialogDescription>
            A new temporary password is generated for {admin.email} and shown to you once. Their current password stops working, and they are signed out on every device. They must change
            the temporary password the first time they sign in.
          </DialogDescription>
        </DialogHeader>
        {problem ? (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <span className="font-medium">{problem.title}.</span> {problem.detail}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={working}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void reset()} disabled={working}>
            {working ? <LoaderCircle className="animate-spin" data-icon="inline-start" aria-hidden="true" /> : null}
            {working ? "Resetting…" : "Reset password"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
