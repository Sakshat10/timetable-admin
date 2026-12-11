"use client"

import { useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Ban, CheckCircle2, Clock, LoaderCircle, MailPlus, TimerOff } from "lucide-react"
import { toast } from "sonner"
import { SectionCard } from "@/components/dashboard/section-card"
import { GenerateRegistrationCode } from "@/components/schools/generate-registration-code"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { ErrorPanel } from "@/components/shared/error-panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { schoolsApi, type InvitationStatus } from "@/lib/api/schools"
import { cannotGenerateReason, invitationStatusLabel, invitationSummary } from "@/lib/schools/invitation"
import { describeApiError, type ErrorDescription } from "@/lib/schools/labels"
import { AFTER_ADMIN_CHANGE, OWNER_QUERY_OPTIONS, invalidateOwnerData, schoolKeys } from "@/lib/schools/query"
import { formatDateTime } from "@/lib/utils/format"

const STATUS_BADGE: Record<InvitationStatus, { variant: "success" | "warning" | "destructive" | "secondary" | "info"; Icon: typeof Clock }> = {
  PENDING: { variant: "info", Icon: Clock },
  CONSUMED: { variant: "success", Icon: CheckCircle2 },
  REVOKED: { variant: "destructive", Icon: Ban },
  EXPIRED: { variant: "warning", Icon: TimerOff },
  NONE: { variant: "secondary", Icon: MailPlus },
}

/** The invitation status as a badge: icon and words, never colour alone. */
export function InvitationBadge({ status }: { status: InvitationStatus }) {
  const { variant, Icon } = STATUS_BADGE[status]
  return (
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {invitationStatusLabel(status)}
    </Badge>
  )
}

/**
 * The school's administrator registration invitation: its STATUS from GET .../registration-invitation (never the code), and the owner's actions on it: generate a new
 * code (GenerateRegistrationCode, which alone ever holds a code) and revoke the pending one. Each change goes to the real API and the status is fetched again afterwards.
 */
export function SchoolRegistrationSection({ school }: { school: { id: string; name: string } }) {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: schoolKeys.invitation(school.id), queryFn: ({ signal }) => schoolsApi.getInvitation(school.id, signal), ...OWNER_QUERY_OPTIONS })
  const [revoking, setRevoking] = useState(false)
  const [problem, setProblem] = useState<ErrorDescription | null>(null)
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const inFlight = useRef(false)

  async function revoke() {
    if (inFlight.current) return
    inFlight.current = true
    setRevoking(true)
    setProblem(null)
    try {
      await schoolsApi.revokeInvitation(school.id)
      toast.success("Registration code revoked", { description: "It can no longer be used. Generate a new one when you are ready to invite the administrator." })
      void invalidateOwnerData(queryClient, AFTER_ADMIN_CHANGE)
    } catch (error) {
      setProblem(describeApiError(error, "revoke the registration code"))
      void queryClient.invalidateQueries({ queryKey: schoolKeys.invitation(school.id) })
    } finally {
      inFlight.current = false
      setRevoking(false)
    }
  }

  const invitation = query.data
  // The generator stays mounted once the status is known: it alone holds a code it has just issued, and that must survive the status turning PENDING.
  const action = invitation ? (
    <>
      {invitation.status === "PENDING" ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setConfirmRevoke(true)} disabled={revoking}>
          {revoking ? <LoaderCircle className="animate-spin" data-icon="inline-start" aria-hidden="true" /> : <Ban data-icon="inline-start" />}
          {revoking ? "Revoking…" : "Revoke code"}
        </Button>
      ) : null}
      <GenerateRegistrationCode school={school} label={invitation.status === "NONE" ? "Generate code" : "Generate new code"} showButton={invitation.canGenerate} onProblem={setProblem} />
    </>
  ) : null
  const blocked = invitation && invitation.status !== "PENDING" && invitation.status !== "CONSUMED" ? cannotGenerateReason(invitation) : null

  return (
    <SectionCard title="Administrator registration" description="The one-time code the school's first administrator registers with" action={action}>
      {query.isPending ? (
        <div role="status" aria-busy="true" aria-label="Loading registration status" className="space-y-2">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="h-4 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorPanel error={describeApiError(query.error, "load the registration status")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : (
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <InvitationBadge status={query.data.status} />
            {query.data.createdAt ? <span className="text-muted-foreground">Issued {formatDateTime(query.data.createdAt)}</span> : null}
          </div>
          <p>{invitationSummary(query.data)}</p>
          {blocked ? <p className="text-muted-foreground">{blocked}</p> : null}
          <p className="text-xs text-muted-foreground">A code is shown only once, when it is issued. Only its status is kept here.</p>
        </div>
      )}
      {problem ? (
        <p role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <span className="font-medium">{problem.title}.</span> {problem.detail}
        </p>
      ) : null}
      <ConfirmDialog
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        title="Revoke the registration code?"
        description={`The pending code for ${school.name} stops working at once; anyone who tries it is refused. You can then generate a new code.`}
        confirmLabel="Revoke code"
        destructive
        onConfirm={() => void revoke()}
      />
    </SectionCard>
  )
}
