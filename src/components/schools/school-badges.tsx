import { Ban, CheckCircle2 } from "lucide-react"
import { SchoolStatusBadge, SubscriptionStatusBadge } from "@/components/dashboard/status-badge"
import { Badge } from "@/components/ui/badge"
import type { SchoolAccess, SchoolStatus, SubscriptionStatus } from "@/lib/api/schools"
import { accessCodeLabel } from "@/lib/schools/labels"

// Badges for REAL backend values. They reuse the console's existing badge look (icon + label, never colour alone). Nothing here derives a status: the school status,
// the subscription status and the access verdict are shown exactly as the backend returned them.

export const SchoolAccountBadge = ({ status }: { status: SchoolStatus }) => <SchoolStatusBadge status={status === "SUSPENDED" ? "suspended" : "active"} />

export const SubscriptionBadge = ({ status }: { status: SubscriptionStatus }) => (
  <SubscriptionStatusBadge status={status.toLowerCase() as Lowercase<SubscriptionStatus>} />
)

/** "Allowed", or the backend's refusal code in words. `access` comes from the backend and is never recomputed here. */
export function AccessBadge({ access }: { access: SchoolAccess }) {
  if (access.allowed) {
    return (
      <Badge variant="success">
        <CheckCircle2 aria-hidden="true" />
        Allowed
      </Badge>
    )
  }
  return (
    <Badge variant="destructive">
      <Ban aria-hidden="true" />
      {accessCodeLabel(access.code)}
    </Badge>
  )
}
