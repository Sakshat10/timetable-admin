import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { OwnerGate } from "@/components/auth/owner-gate"
import { SchoolDetailView } from "@/components/schools/school-detail-view"
import { Skeleton } from "@/components/ui/skeleton"
import { isSchoolId } from "@/lib/api/schools"

// The title is generic on purpose: a school's name is real data, and metadata is emitted before the owner session is confirmed.
export const metadata: Metadata = { title: "School details" }

// There is no generateStaticParams: school ids are not known at build time. The page reads the route param inside <Suspense>, behind OwnerGate, and hands only the
// (validated) id to the browser component, which loads the school through the same-origin proxy.
export default function SchoolDetailPage({ params }: PageProps<"/schools/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" aria-label="Loading school" />}>
      <OwnerGate>
        <Link href="/schools" className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          <ArrowLeft className="size-3.5" aria-hidden="true" /> All schools
        </Link>
        <SchoolDetail params={params} />
      </OwnerGate>
    </Suspense>
  )
}

async function SchoolDetail({ params }: Pick<PageProps<"/schools/[id]">, "params">) {
  const { id } = await params
  // Anything that is not a UUID can never be a school: 404 here, before any request is made for it.
  if (!isSchoolId(id)) notFound()
  return <SchoolDetailView schoolId={id} />
}
