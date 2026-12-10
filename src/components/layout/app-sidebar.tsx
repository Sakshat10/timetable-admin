import { BrandLogo } from "@/components/layout/brand-logo"
import { SidebarNav } from "@/components/layout/sidebar-nav"

export function AppSidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r bg-sidebar lg:flex">
      <div className="flex h-16 items-center border-b px-4">
        <BrandLogo />
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        <SidebarNav />
      </div>
      <p className="border-t p-4 text-xs text-muted-foreground">Platform owner portal · Preview build</p>
    </aside>
  )
}
