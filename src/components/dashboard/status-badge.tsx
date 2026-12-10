import { Ban, CheckCircle2, Clock, PauseCircle, XCircle, type LucideIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"

type Variant = "success" | "warning" | "info" | "secondary" | "destructive"
interface BadgeConfig {
  label: string
  variant: Variant
  icon: LucideIcon
}

function StatusPill({ config }: { config: BadgeConfig }) {
  const { label, variant, icon: Icon } = config
  return (
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  )
}

// Status is always conveyed by icon and label, never by colour alone. These are the backend's own statuses.
type SchoolStatus = "active" | "suspended"
type SubscriptionStatus = "active" | "trial" | "expired" | "cancelled" | "suspended"

const schoolStatus: Record<SchoolStatus, BadgeConfig> = {
  active: { label: "Active", variant: "success", icon: CheckCircle2 },
  suspended: { label: "Suspended", variant: "secondary", icon: PauseCircle },
}

const subscriptionStatus: Record<SubscriptionStatus, BadgeConfig> = {
  active: { label: "Active", variant: "success", icon: CheckCircle2 },
  trial: { label: "Trial", variant: "info", icon: Clock },
  expired: { label: "Expired", variant: "destructive", icon: XCircle },
  cancelled: { label: "Cancelled", variant: "secondary", icon: Ban },
  suspended: { label: "Suspended", variant: "secondary", icon: PauseCircle },
}

export const SchoolStatusBadge = ({ status }: { status: SchoolStatus }) => <StatusPill config={schoolStatus[status]} />
export const SubscriptionStatusBadge = ({ status }: { status: SubscriptionStatus }) => <StatusPill config={subscriptionStatus[status]} />
