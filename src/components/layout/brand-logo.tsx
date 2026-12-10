import Link from "next/link"
import { CalendarClock } from "lucide-react"

export function BrandLogo({ href = "/overview" }: { href?: string }) {
  return (
    <Link href={href} className="flex items-center gap-2.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <CalendarClock className="size-4.5" aria-hidden="true" />
      </span>
      <span className="flex flex-col leading-tight">
        <span className="text-sm font-semibold tracking-tight">Timetable Maker</span>
        <span className="text-xs text-muted-foreground">Platform Console</span>
      </span>
    </Link>
  )
}
