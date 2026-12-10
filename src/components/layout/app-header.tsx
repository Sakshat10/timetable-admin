import { HeaderBreadcrumb } from "@/components/layout/header-breadcrumb"
import { MobileNav } from "@/components/layout/mobile-nav"
import { UserMenu } from "@/components/layout/user-menu"
import type { OwnerIdentity } from "@/lib/platform-proxy/session"

// The header holds only what works: navigation context and the signed-in owner's menu. (No search box or notifications: the platform has neither.)
export function AppHeader({ owner }: { owner: OwnerIdentity }) {
  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-6">
      <MobileNav />
      <HeaderBreadcrumb />
      <div className="ml-auto flex items-center gap-2">
        <UserMenu owner={owner} />
      </div>
    </header>
  )
}
