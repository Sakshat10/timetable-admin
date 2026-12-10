import {
  BarChart3,
  CreditCard,
  HeartPulse,
  LayoutDashboard,
  ScrollText,
  School,
  Settings,
  type LucideIcon,
} from "lucide-react"

export interface NavItem {
  title: string
  href: string
  icon: LucideIcon
}

export const navItems: readonly NavItem[] = [
  { title: "Overview", href: "/overview", icon: LayoutDashboard },
  { title: "Schools", href: "/schools", icon: School },
  { title: "Subscriptions", href: "/subscriptions", icon: CreditCard },
  { title: "Analytics", href: "/analytics", icon: BarChart3 },
  { title: "Audit Logs", href: "/audit-logs", icon: ScrollText },
  { title: "System Health", href: "/system-health", icon: HeartPulse },
  { title: "Settings", href: "/settings", icon: Settings },
]
