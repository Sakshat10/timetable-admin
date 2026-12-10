import { CheckCircle2, PauseCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"

export function AdminActiveBadge({ active }: { active: boolean }) {
  return active ? (
    <Badge variant="success">
      <CheckCircle2 aria-hidden="true" />
      Active
    </Badge>
  ) : (
    <Badge variant="secondary">
      <PauseCircle aria-hidden="true" />
      Deactivated
    </Badge>
  )
}
