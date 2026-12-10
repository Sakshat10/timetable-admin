"use client"

import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { LoaderCircle } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { schoolsApi } from "@/lib/api/schools"
import { accessCodeExplanation, describeApiError } from "@/lib/schools/labels"
import { isNoChange, schoolNoChangeNotice } from "@/lib/schools/notices"
import { AFTER_SCHOOL_CHANGE, invalidateOwnerData } from "@/lib/schools/query"

export type SchoolStatusAction = "suspend" | "reactivate"

/** The most the backend accepts for a suspension reason. */
const REASON_MAX_LENGTH = 500

/**
 * Confirmation, then the real PATCH /api/platform/schools/:id/suspend or /reactivate. Nothing is changed locally first: the status shown afterwards is whatever the
 * backend returns when the school and the list are fetched again. The dialog stays open (and says why) when the backend refuses, and closes only on success or on a
 * 409 NO_CHANGE (someone else already made the change), after refreshing the data in both cases.
 */
export function SchoolStatusConfirm({
  school,
  action,
  open,
  onOpenChange,
}: {
  school: { id: string; name: string }
  action: SchoolStatusAction
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const suspending = action === "suspend"
  const queryClient = useQueryClient()
  const [reason, setReason] = useState("")

  const mutation = useMutation({
    mutationFn: () => (suspending ? schoolsApi.suspend(school.id, reason) : schoolsApi.reactivate(school.id)),
    onSuccess: (result) => {
      void invalidateOwnerData(queryClient, AFTER_SCHOOL_CHANGE)
      if (!suspending && !result.school.access.allowed) {
        // The account is active again, but the backend says the school is still refused (for example an expired subscription). Say so; do not call it restored.
        toast.warning("School reactivated, but access is still refused", { description: accessCodeExplanation(result.school.access.code) })
      } else {
        toast.success(result.message)
      }
      onOpenChange(false)
    },
    onError: (error) => {
      if (isNoChange(error)) {
        void invalidateOwnerData(queryClient, AFTER_SCHOOL_CHANGE)
        const notice = schoolNoChangeNotice(action, school.name)
        toast.info(notice.title, { description: notice.description })
        onOpenChange(false)
      }
      // every other refusal stays in the dialog, below
    },
  })

  const failure = mutation.isError && !isNoChange(mutation.error) ? describeApiError(mutation.error, suspending ? "suspend the school" : "reactivate the school") : null

  return (
    <Dialog open={open} onOpenChange={(next) => (mutation.isPending && !next ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{suspending ? `Suspend ${school.name}?` : `Reactivate ${school.name}?`}</DialogTitle>
          <DialogDescription>
            {suspending
              ? "Suspending blocks this school's administrators from signing in, and any open session is refused on its next request. Nothing is deleted: the school's data is kept, and you can reactivate the school at any time."
              : "Reactivating restores the school account. It does not change the subscription: if the subscription has expired, been cancelled or suspended, or has not started yet, the school is still refused and its page will say why."}
          </DialogDescription>
        </DialogHeader>

        {suspending ? (
          <div className="space-y-1.5">
            <Label htmlFor="suspend-reason">Reason (optional)</Label>
            <Textarea
              id="suspend-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={REASON_MAX_LENGTH}
              rows={3}
              disabled={mutation.isPending}
              aria-describedby="suspend-reason-hint"
            />
            <p id="suspend-reason-hint" className="text-xs text-muted-foreground">
              Recorded in the audit trail only. It is not shown to the school.
            </p>
          </div>
        ) : null}

        {failure ? (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <span className="font-medium">{failure.title}.</span> {failure.detail}
          </p>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="button" variant={suspending ? "destructive" : "default"} onClick={() => mutation.mutate()} disabled={mutation.isPending}>
            {mutation.isPending ? <LoaderCircle className="animate-spin" data-icon="inline-start" aria-hidden="true" /> : null}
            {mutation.isPending ? (suspending ? "Suspending…" : "Reactivating…") : suspending ? "Suspend school" : "Reactivate school"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
