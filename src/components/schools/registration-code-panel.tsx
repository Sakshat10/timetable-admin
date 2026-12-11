"use client"

import { useState } from "react"
import { Eye, EyeOff, ShieldAlert } from "lucide-react"
import { CopyButton } from "@/components/shared/copy-button"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/utils/format"

function DetailRow({ label, value, copyLabel }: { label: string; value: string; copyLabel: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <code className="block break-all font-mono text-sm" translate="no">
          {value}
        </code>
      </div>
      <CopyButton value={value} label={copyLabel}>
        Copy
      </CopyButton>
    </div>
  )
}

/**
 * The School ID and the one-time registration code, as shown right after they are issued (school creation, or a new code from the school page). The code is masked until
 * the owner asks to see it, and copied only by an explicit click. It is never stored by this component's parent beyond its own state, and the backend cannot show it again.
 */
export function RegistrationCodePanel({ schoolId, registrationCode, expiresAt }: { schoolId: string; registrationCode: string; expiresAt: string }) {
  const [showCode, setShowCode] = useState(false)
  return (
    <div className="space-y-3">
      <div role="alert" className="flex items-start gap-2 rounded-lg border border-warning-foreground/30 bg-warning p-3 text-sm text-warning-foreground">
        <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium">The registration code is shown only once and cannot be recovered from this console.</p>
          <p>
            Share the School ID and the code with the school&apos;s administrator securely (not in a public channel). They register on the school app with both, their email and a
            password they choose. The code works once and expires {formatDateTime(expiresAt)}.
          </p>
        </div>
      </div>
      <DetailRow label="School ID (UUID)" value={schoolId} copyLabel="School ID" />
      <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground" id="registration-code-label">
            Registration code
          </p>
          <code className="block break-all font-mono text-sm" translate="no" aria-labelledby="registration-code-label">
            {showCode ? registrationCode : "•".repeat(24)}
          </code>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setShowCode((shown) => !shown)} aria-pressed={showCode}>
            {showCode ? <EyeOff data-icon="inline-start" /> : <Eye data-icon="inline-start" />}
            {showCode ? "Hide" : "Show"}
          </Button>
          <CopyButton value={registrationCode} label="Registration code">
            Copy
          </CopyButton>
        </div>
      </div>
    </div>
  )
}
