import type { Metadata } from "next"
import { Suspense } from "react"
import { OwnerGate } from "@/components/auth/owner-gate"
import { PageHeader } from "@/components/layout/page-header"
import { CreateSchoolForm } from "@/components/schools/create-school-form"
import { Skeleton } from "@/components/ui/skeleton"

export const metadata: Metadata = { title: "Create School" }

// The form reads today's date when it mounts, so it sits inside <Suspense>; OwnerGate keeps the whole page out of the response for any session the backend rejects.
export default function CreateSchoolPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 max-w-3xl rounded-xl" aria-label="Loading form" />}>
      <OwnerGate>
        <PageHeader title="Create School" description="Set up a new school, its first administrator and its subscription." />
        <div className="max-w-3xl">
          <CreateSchoolForm />
        </div>
      </OwnerGate>
    </Suspense>
  )
}
