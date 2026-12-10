"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { navItems } from "@/lib/navigation"

export function HeaderBreadcrumb() {
  const pathname = usePathname()
  const current = navItems.find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
  // A page below a section, e.g. /schools/new or /schools/<uuid>.
  const child = current && pathname !== current.href ? (pathname === `${current.href}/new` ? "New school" : "Details") : null

  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem className="hidden sm:inline-flex">
          <BreadcrumbLink asChild>
            <Link href="/overview">Platform</Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator className="hidden sm:block" />
        <BreadcrumbItem>
          {child && current ? (
            <BreadcrumbLink asChild>
              <Link href={current.href}>{current.title}</Link>
            </BreadcrumbLink>
          ) : (
            <BreadcrumbPage>{current?.title ?? "Console"}</BreadcrumbPage>
          )}
        </BreadcrumbItem>
        {child ? (
          <>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{child}</BreadcrumbPage>
            </BreadcrumbItem>
          </>
        ) : null}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
