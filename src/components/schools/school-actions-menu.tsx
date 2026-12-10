"use client"

import { useState } from "react"
import Link from "next/link"
import { Copy, Eye, MoreHorizontal, PauseCircle, PlayCircle } from "lucide-react"
import { toast } from "sonner"
import { SchoolStatusConfirm, type SchoolStatusAction } from "@/components/schools/school-status-confirm"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { SchoolStatus } from "@/lib/api/schools"

/** Row actions for a school in the list. The status is the backend's; suspending or reactivating goes through the real API (with a confirmation first). */
export function SchoolActionsMenu({ school }: { school: { id: string; name: string; status: SchoolStatus } }) {
  const [action, setAction] = useState<SchoolStatusAction | null>(null)
  const suspended = school.status === "SUSPENDED"

  async function copyId() {
    try {
      await navigator.clipboard.writeText(school.id)
      toast.success("School UUID copied")
    } catch {
      toast.error("Could not copy to the clipboard")
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${school.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuLabel>Actions</DropdownMenuLabel>
          <DropdownMenuItem asChild>
            <Link href={`/schools/${school.id}`}>
              <Eye /> View details
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={copyId}>
            <Copy /> Copy School UUID
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {suspended ? (
            <DropdownMenuItem onSelect={() => setAction("reactivate")}>
              <PlayCircle /> Reactivate school
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem variant="destructive" onSelect={() => setAction("suspend")}>
              <PauseCircle /> Suspend school
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {action ? <SchoolStatusConfirm school={school} action={action} open onOpenChange={(open) => !open && setAction(null)} /> : null}
    </>
  )
}
