"use client"

import { useEffect, useState } from "react"
import { RegistrationCodePanel } from "@/components/schools/registration-code-panel"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { CopyButton } from "@/components/shared/copy-button"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { CreatedSchool } from "@/lib/api/schools"
import { registrationShareText } from "@/lib/schools/invitation"
import { schoolTypeLabel } from "@/lib/schools/labels"
import { formatDate } from "@/lib/utils/format"

/**
 * The one-time registration code screen. The code is displayed here and nowhere else, only on request (Show), copied only by an explicit click, and it cannot be shown
 * again: the backend stores only its hash. Leaving asks for confirmation; closing or reloading the tab warns first. If the code is lost, the owner revokes it and
 * generates a new one on the school's page.
 */
export function CreatedSchoolResult({
  created,
  onCreateAnother,
  onLeave,
}: {
  created: CreatedSchool
  onCreateAnother: () => void
  /** Called with where the owner chose to go, after they confirmed. */
  onLeave: (href: string) => void
}) {
  // Where the owner chose to go ("again" = start another school); nothing happens until they confirm, because the code cannot be shown again.
  const [leaveTo, setLeaveTo] = useState<string | "again" | null>(null)
  const invitation = created.registrationInvitation

  // The code is shown once: warn before the tab is closed or reloaded.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [])

  const shareText = registrationShareText({ schoolName: created.schoolName, schoolId: created.schoolId, registrationCode: invitation.registrationCode, expiresAt: invitation.expiresAt })

  return (
    <div className="space-y-4">
      <Card className="shadow-xs">
        <CardHeader>
          <CardTitle className="text-lg font-semibold">{created.schoolName} was created</CardTitle>
          <CardDescription>
            {schoolTypeLabel(created.schoolType)} school, code <span className="font-mono">{created.schoolCode}</span>
            {created.subscription ? (
              <>
                , plan <span className="font-mono">{created.subscription.plan}</span> ({created.subscription.status.toLowerCase()}, {formatDate(created.subscription.startDate)} to{" "}
                {formatDate(created.subscription.endDate)})
              </>
            ) : null}
            .
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <RegistrationCodePanel schoolId={created.schoolId} registrationCode={invitation.registrationCode} expiresAt={invitation.expiresAt} />

          <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
            <CopyButton value={shareText} label="Registration details" variant="secondary" size="default">
              Copy details for the school
            </CopyButton>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" variant="outline" onClick={() => setLeaveTo("again")}>
                Create another school
              </Button>
              <Button type="button" variant="outline" onClick={() => setLeaveTo(`/schools/${created.schoolId}`)}>
                View school
              </Button>
              <Button type="button" onClick={() => setLeaveTo("/schools")}>
                Done
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={leaveTo !== null}
        onOpenChange={(open) => !open && setLeaveTo(null)}
        title="Leave this screen?"
        description="The registration code cannot be shown again. Make sure you have copied it and shared it securely. If it is lost, revoke it on the school's page and generate a new one."
        confirmLabel="Leave screen"
        onConfirm={() => (leaveTo === "again" ? onCreateAnother() : leaveTo && onLeave(leaveTo))}
      />
    </div>
  )
}
