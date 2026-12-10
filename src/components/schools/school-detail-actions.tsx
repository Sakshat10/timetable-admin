"use client"

import { useState } from "react"
import { PauseCircle, PlayCircle } from "lucide-react"
import { SchoolStatusConfirm, type SchoolStatusAction } from "@/components/schools/school-status-confirm"
import { Button } from "@/components/ui/button"
import type { SchoolStatus } from "@/lib/api/schools"

/** Suspend or reactivate, depending on the school's backend status. Both ask for confirmation and call the real API. */
export function SchoolDetailActions({ school }: { school: { id: string; name: string; status: SchoolStatus } }) {
  const [action, setAction] = useState<SchoolStatusAction | null>(null)
  return (
    <>
      {school.status === "SUSPENDED" ? (
        <Button onClick={() => setAction("reactivate")}>
          <PlayCircle data-icon="inline-start" /> Reactivate school
        </Button>
      ) : (
        <Button variant="destructive" onClick={() => setAction("suspend")}>
          <PauseCircle data-icon="inline-start" /> Suspend school
        </Button>
      )}
      {action ? <SchoolStatusConfirm school={school} action={action} open onOpenChange={(open) => !open && setAction(null)} /> : null}
    </>
  )
}
