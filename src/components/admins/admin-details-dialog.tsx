"use client"

import { useQuery } from "@tanstack/react-query"
import { Skeleton } from "@/components/ui/skeleton"
import { CopyButton } from "@/components/shared/copy-button"
import { ErrorPanel } from "@/components/shared/error-panel"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { schoolAdminsApi } from "@/lib/api/school-admins"
import { adminPasswordState, describeApiError } from "@/lib/schools/labels"
import { OWNER_DATA_GC_MS, OWNER_DATA_STALE_MS, schoolKeys, shouldRetryOwnerQuery } from "@/lib/schools/query"
import { formatDate, formatDateTime } from "@/lib/utils/format"
import { AdminActiveBadge } from "@/components/admins/admin-badges"

/** One administrator's details from GET .../admins/:adminId. Only what the backend returns: no last login, invitation or usage. */
export function AdminDetailsDialog({ schoolId, adminId, name, onClose }: { schoolId: string; adminId: string; name: string; onClose: () => void }) {
  const query = useQuery({
    queryKey: schoolKeys.admin(schoolId, adminId),
    queryFn: ({ signal }) => schoolAdminsApi.get(schoolId, adminId, signal),
    staleTime: OWNER_DATA_STALE_MS,
    gcTime: OWNER_DATA_GC_MS,
    retry: shouldRetryOwnerQuery,
  })
  const admin = query.data
  const state = admin ? adminPasswordState(admin) : null
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{admin?.name ?? name}</DialogTitle>
          <DialogDescription>Administrator details</DialogDescription>
        </DialogHeader>
        {query.isPending ? (
          <div role="status" aria-busy="true" aria-label="Loading administrator" className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : query.isError ? (
          <ErrorPanel error={describeApiError(query.error, "load this administrator")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
        ) : admin ? (
          <dl className="space-y-4 text-sm">
            <div>
              <dt className="text-xs font-medium text-muted-foreground">Email</dt>
              <dd className="mt-0.5 flex items-center gap-2 break-all">
                {admin.email}
                <CopyButton value={admin.email} label="Email" variant="ghost" size="icon-sm" />
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-muted-foreground">Account</dt>
              <dd className="mt-0.5">
                <AdminActiveBadge active={admin.isActive} />
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-muted-foreground">Password</dt>
              <dd className="mt-0.5">
                {state === "must-change"
                  ? "Must change the temporary password at next sign-in"
                  : state === "changed" && admin.passwordChangedAt
                    ? `Changed on ${formatDateTime(admin.passwordChangedAt)}`
                    : "No change required"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-muted-foreground">Added</dt>
              <dd className="mt-0.5">{formatDate(admin.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-muted-foreground">Administrator ID</dt>
              <dd className="mt-0.5 flex items-center gap-2">
                <code className="font-mono text-xs break-all">{admin.id}</code>
                <CopyButton value={admin.id} label="Administrator ID" variant="ghost" size="icon-sm" />
              </dd>
            </div>
          </dl>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
