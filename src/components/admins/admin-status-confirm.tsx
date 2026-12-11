"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { LoaderCircle, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { schoolAdminsApi } from "@/lib/api/school-admins"
import { accessCodeExplanation, adminDisplayName, describeApiError } from "@/lib/schools/labels"
import { adminDeactivatedNotice, adminNoChangeNotice, adminReactivatedNotice, isNoChange, onlyActiveAdminWarning } from "@/lib/schools/notices"
import { AFTER_ADMIN_CHANGE, invalidateOwnerData } from "@/lib/schools/query"

export type AdminStatusAction = "deactivate" | "reactivate"

/**
 * Confirmation, then the real PATCH .../deactivate or .../reactivate. The dialog says what the action does to sessions (a deactivation signs the administrator out on
 * every device; a reactivation signs nobody out and needs a fresh sign-in), and it never claims a reactivated administrator can sign in when the backend's
 * `schoolAccess` says the SCHOOL still refuses them. `activeAdminCount` is the number of active administrators of this school, from the real list: the backend has no
 * last-administrator rule, so this is an advisory only.
 */
export function AdminStatusConfirm({
  school,
  admin,
  action,
  activeAdminCount,
  open,
  onOpenChange,
}: {
  school: { id: string; name: string }
  admin: { id: string; name: string | null; email: string }
  action: AdminStatusAction
  activeAdminCount: number
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const deactivating = action === "deactivate"
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationFn: () => (deactivating ? schoolAdminsApi.deactivate(school.id, admin.id) : schoolAdminsApi.reactivate(school.id, admin.id)),
    onSuccess: ({ result }) => {
      void invalidateOwnerData(queryClient, AFTER_ADMIN_CHANGE)
      if (deactivating) {
        const notice = adminDeactivatedNotice(adminDisplayName(admin), result.devicesSignedOut)
        toast.success(notice.title, { description: notice.description })
      } else {
        const { notice, stillRefused } = adminReactivatedNotice(adminDisplayName(admin), result.schoolAccess.allowed, accessCodeExplanation(result.schoolAccess.code))
        if (stillRefused) toast.warning(notice.title, { description: notice.description })
        else toast.success(notice.title, { description: notice.description })
      }
      onOpenChange(false)
    },
    onError: (error) => {
      if (isNoChange(error)) {
        void invalidateOwnerData(queryClient, AFTER_ADMIN_CHANGE)
        const notice = adminNoChangeNotice(action, adminDisplayName(admin))
        toast.info(notice.title, { description: notice.description })
        onOpenChange(false)
      }
    },
  })

  const failure = mutation.isError && !isNoChange(mutation.error) ? describeApiError(mutation.error, `${action} the administrator`) : null
  const onlyActive = deactivating && activeAdminCount <= 1

  return (
    <Dialog open={open} onOpenChange={(next) => (mutation.isPending && !next ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{deactivating ? `Deactivate ${adminDisplayName(admin)}?` : `Reactivate ${adminDisplayName(admin)}?`}</DialogTitle>
          <DialogDescription>
            {deactivating
              ? `${admin.email} will be signed out on every device and cannot sign in until you reactivate them. Nothing is deleted.`
              : `${admin.email} will be able to sign in again, and will need to sign in afresh. Reactivating does not override a suspended school or an expired, cancelled or suspended subscription: if the school is still refused, they still cannot sign in.`}
          </DialogDescription>
        </DialogHeader>

        {onlyActive ? (
          <p role="alert" className="flex items-start gap-2 rounded-lg border border-warning-foreground/30 bg-warning p-3 text-sm text-warning-foreground">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              {onlyActiveAdminWarning(school.name)}
            </span>
          </p>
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
          <Button type="button" variant={deactivating ? "destructive" : "default"} onClick={() => mutation.mutate()} disabled={mutation.isPending}>
            {mutation.isPending ? <LoaderCircle className="animate-spin" data-icon="inline-start" aria-hidden="true" /> : null}
            {mutation.isPending ? (deactivating ? "Deactivating…" : "Reactivating…") : deactivating ? "Deactivate administrator" : "Reactivate administrator"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
