"use client"

import { TriangleAlert } from "lucide-react"
import { EmptyState } from "@/components/dashboard/empty-state"
import { Button } from "@/components/ui/button"

export default function DashboardError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4 py-16">
      <EmptyState icon={TriangleAlert} title="Something went wrong" description="This page failed to load. Try again, and contact engineering if it keeps happening." />
      <Button variant="outline" onClick={() => retry()}>
        Try again
      </Button>
    </div>
  )
}
