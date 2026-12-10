import Link from "next/link"
import { SearchX } from "lucide-react"
import { EmptyState } from "@/components/dashboard/empty-state"
import { Button } from "@/components/ui/button"

export default function SchoolNotFound() {
  return (
    <div className="flex flex-col items-center gap-4 py-16">
      <EmptyState icon={SearchX} title="School not found" description="No school has that UUID. It may have been mistyped." />
      <Button asChild variant="outline">
        <Link href="/schools">Back to schools</Link>
      </Button>
    </div>
  )
}
