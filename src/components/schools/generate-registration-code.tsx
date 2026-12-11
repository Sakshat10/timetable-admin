"use client"

import { useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { KeyRound, LoaderCircle } from "lucide-react"
import { RegistrationCodePanel } from "@/components/schools/registration-code-panel"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { CopyButton } from "@/components/shared/copy-button"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { schoolsApi, type IssuedInvitation } from "@/lib/api/schools"
import { registrationShareText } from "@/lib/schools/invitation"
import { describeApiError, type ErrorDescription } from "@/lib/schools/labels"
import { AFTER_ADMIN_CHANGE, invalidateOwnerData, schoolKeys } from "@/lib/schools/query"

/**
 * "Generate code": the real POST .../registration-invitation, then a one-time result dialog.
 *
 * The registration code is the one secret here. It exists only in `issued`, this component's state. Generation is a plain awaited request, NOT a React Query query or
 * mutation, so no cache entry is made; the code is not put in storage, a URL, a toast or a log; it is shown only on request (Show) and copied only by an explicit click;
 * and it is dropped when the dialog is closed or this component unmounts. The backend stores only its hash, so it cannot be shown again.
 */
export function GenerateRegistrationCode({
  school,
  label,
  showButton,
  onProblem,
}: {
  school: { id: string; name: string }
  label: string
  /** Whether a code can be generated now. The component stays mounted either way, so a code just issued stays on screen when the status turns PENDING. */
  showButton: boolean
  /** Where a failure is reported (the section shows it under the status). */
  onProblem: (problem: ErrorDescription | null) => void
}) {
  const queryClient = useQueryClient()
  const [issued, setIssued] = useState<IssuedInvitation | null>(null)
  const [working, setWorking] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  // A double click must not send a second request (the second would be refused as INVITATION_PENDING, which would only confuse).
  const inFlight = useRef(false)

  // The code is shown once: warn before the tab is closed or reloaded while it is on screen. Leaving the page clears the state.
  useEffect(() => {
    if (!issued) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [issued])
  useEffect(() => () => setIssued(null), [])

  async function generate() {
    if (inFlight.current) return
    inFlight.current = true
    setWorking(true)
    onProblem(null)
    try {
      setIssued(await schoolsApi.generateInvitation(school.id))
      void invalidateOwnerData(queryClient, AFTER_ADMIN_CHANGE)
    } catch (error) {
      const described = describeApiError(error, "generate a registration code")
      const kind = typeof error === "object" && error !== null ? String((error as { kind?: unknown }).kind) : ""
      // A lost reply may still have issued a code that nobody saw: the status will then show it as pending, and revoking it is the safe next step.
      onProblem(["network", "server", "unexpected"].includes(kind) ? { ...described, detail: `${described.detail} If the status now shows a pending code you did not receive, revoke it and generate a new one.` } : described)
      void queryClient.invalidateQueries({ queryKey: schoolKeys.invitation(school.id) })
    } finally {
      inFlight.current = false
      setWorking(false)
    }
  }

  return (
    <>
      {showButton || working ? (
        <Button type="button" size="sm" onClick={() => void generate()} disabled={working}>
          {working ? <LoaderCircle className="animate-spin" data-icon="inline-start" aria-hidden="true" /> : <KeyRound data-icon="inline-start" />}
          {working ? "Generating…" : label}
        </Button>
      ) : null}
      {issued ? (
        <>
          <Dialog open onOpenChange={(open) => !open && setConfirmClose(true)}>
            <DialogContent className="sm:max-w-lg" onInteractOutside={(event) => event.preventDefault()}>
              <DialogHeader>
                <DialogTitle>New registration code for {school.name}</DialogTitle>
                <DialogDescription>Share it with the school&apos;s administrator. It registers one administrator, once.</DialogDescription>
              </DialogHeader>
              <RegistrationCodePanel schoolId={school.id} registrationCode={issued.registrationCode} expiresAt={issued.expiresAt} />
              <DialogFooter className="sm:justify-between">
                <CopyButton
                  value={registrationShareText({ schoolName: school.name, schoolId: school.id, registrationCode: issued.registrationCode, expiresAt: issued.expiresAt })}
                  label="Registration details"
                  variant="secondary"
                  size="default"
                >
                  Copy details for the school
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
            description="The registration code cannot be shown again. Make sure you have copied it and shared it securely. If it is lost, revoke it and generate a new one."
            confirmLabel="Close screen"
            onConfirm={() => {
              setConfirmClose(false)
              setIssued(null)
            }}
          />
        </>
      ) : null}
    </>
  )
}
