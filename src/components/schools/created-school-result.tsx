"use client"

import { useEffect, useState } from "react"
import { Eye, EyeOff, ShieldAlert } from "lucide-react"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { CopyButton } from "@/components/shared/copy-button"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { CreatedSchool } from "@/lib/api/schools"
import { schoolTypeLabel } from "@/lib/schools/labels"
import { formatDate } from "@/lib/utils/format"

function CredentialRow({ label, value, copyLabel, children }: { label: string; value: string; copyLabel: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <code className="block truncate font-mono text-sm" translate="no">
          {children ?? value}
        </code>
      </div>
      <CopyButton value={value} label={copyLabel}>
        Copy
      </CopyButton>
    </div>
  )
}

/**
 * The one-time credentials screen. The temporary password is displayed here and nowhere else, only on request (Show), copied only by an explicit click, and it
 * cannot be shown again: the backend does not store it. Leaving asks for confirmation; closing or reloading the tab warns first.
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
  const [showPassword, setShowPassword] = useState(false)
  // Where the owner chose to go ("again" = start another school); nothing happens until they confirm, because the password cannot be shown again.
  const [leaveTo, setLeaveTo] = useState<string | "again" | null>(null)

  // The password is shown once: warn before the tab is closed or reloaded.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [])

  const allCredentials = [
    `School: ${created.schoolName}`,
    `School ID (UUID): ${created.schoolId}`,
    `School code: ${created.schoolCode}`,
    `Administrator: ${created.adminName}`,
    `Administrator email: ${created.adminEmail}`,
    `Temporary password: ${created.temporaryPassword}`,
    "",
    "The administrator signs in with the school ID, this email and the temporary password, and must change the password at first sign-in.",
  ].join("\n")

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
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-warning-foreground/30 bg-warning p-3 text-sm text-warning-foreground">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-medium">The temporary password is shown only once and cannot be recovered from this console.</p>
              <p>
                Copy it now and share it with the administrator securely, not in a public channel. {created.mustChangePassword ? "They must change it the first time they sign in." : null}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <CredentialRow label="School ID (UUID)" value={created.schoolId} copyLabel="School ID" />
            <CredentialRow label={`Administrator email (${created.adminName})`} value={created.adminEmail} copyLabel="Administrator email" />
            <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">Temporary password</p>
                <code className="block truncate font-mono text-sm" translate="no">
                  {showPassword ? created.temporaryPassword : "•".repeat(Math.min(created.temporaryPassword.length, 24))}
                </code>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setShowPassword((shown) => !shown)} aria-pressed={showPassword}>
                  {showPassword ? <EyeOff data-icon="inline-start" /> : <Eye data-icon="inline-start" />}
                  {showPassword ? "Hide" : "Show"}
                </Button>
                <CopyButton value={created.temporaryPassword} label="Temporary password">
                  Copy
                </CopyButton>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
            <CopyButton value={allCredentials} label="All credentials" variant="secondary" size="default">
              Copy all credentials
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
        description="The temporary password cannot be shown again. Make sure you have copied the credentials and shared them securely."
        confirmLabel="Leave screen"
        onConfirm={() => (leaveTo === "again" ? onCreateAnother() : leaveTo && onLeave(leaveTo))}
      />
    </div>
  )
}
