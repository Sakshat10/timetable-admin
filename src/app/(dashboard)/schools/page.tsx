import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"
import { Plus } from "lucide-react"
import { OwnerGate } from "@/components/auth/owner-gate"
import { SectionCard } from "@/components/dashboard/section-card"
import { PageHeader } from "@/components/layout/page-header"
import { SchoolsBrowser } from "@/components/schools/schools-browser"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

export const metadata: Metadata = { title: "Schools" }

// Nothing of this page is rendered until the backend has confirmed the owner session (OwnerGate), and no school data is fetched on the server at all: the table loads
// in the browser through the same-origin proxy, so a school record is never part of the HTML or the streamed server payload.
export default function SchoolsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" aria-label="Loading schools" />}>
      <OwnerGate>
        <PageHeader
          title="Schools"
          description="Every school on the platform, with its subscription and whether it can currently be used."
          actions={
            <Button asChild>
              <Link href="/schools/new">
                <Plus data-icon="inline-start" /> Create School
              </Link>
            </Button>
          }
        />
        <SectionCard title="All schools" description="Search and filter; newest first">
          <SchoolsBrowser />
        </SectionCard>
      </OwnerGate>
    </Suspense>
  )
}
