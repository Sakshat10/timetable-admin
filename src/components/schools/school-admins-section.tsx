"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Eye, KeyRound, MoreHorizontal, PauseCircle, PlayCircle } from "lucide-react"
import { AdminActiveBadge } from "@/components/admins/admin-badges"
import { AdminDetailsDialog } from "@/components/admins/admin-details-dialog"
import { AdminResetPassword } from "@/components/admins/admin-reset-password"
import { AdminStatusConfirm, type AdminStatusAction } from "@/components/admins/admin-status-confirm"
import { SectionCard } from "@/components/dashboard/section-card"
import { ErrorPanel } from "@/components/shared/error-panel"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { schoolAdminsApi, type SchoolAdminRecord } from "@/lib/api/school-admins"
import { adminDisplayName, adminPasswordState, describeApiError } from "@/lib/schools/labels"
import { OWNER_DATA_GC_MS, OWNER_DATA_STALE_MS, schoolKeys, shouldRetryOwnerQuery } from "@/lib/schools/query"
import { formatDate } from "@/lib/utils/format"

type Pending = { kind: "details" | "reset" | AdminStatusAction; admin: SchoolAdminRecord }

function PasswordCell({ admin }: { admin: SchoolAdminRecord }) {
  const state = adminPasswordState(admin)
  if (state === "must-change") return <span>Must change the temporary password at next sign-in</span>
  if (state === "changed" && admin.passwordChangedAt) return <span>Changed on {formatDate(admin.passwordChangedAt)}</span>
  return <span className="text-muted-foreground">No change required</span>
}

/**
 * The school's administrators from GET .../admins, with details, deactivate, reactivate and password reset. Each change asks for confirmation first, goes to the real
 * API, and the list is fetched again afterwards: nothing is edited locally.
 */
export function SchoolAdministratorsSection({ school }: { school: { id: string; name: string } }) {
  const [pending, setPending] = useState<Pending | null>(null)
  const query = useQuery({
    queryKey: schoolKeys.admins(school.id),
    queryFn: ({ signal }) => schoolAdminsApi.list(school.id, signal),
    staleTime: OWNER_DATA_STALE_MS,
    gcTime: OWNER_DATA_GC_MS,
    retry: shouldRetryOwnerQuery,
  })
  const admins = query.data
  const activeCount = admins?.filter((admin) => admin.isActive).length ?? 0
  const close = () => setPending(null)

  return (
    <SectionCard title="Administrators" description="People who can sign in to this school">
      {query.isPending ? (
        <div role="status" aria-busy="true" aria-label="Loading administrators" className="space-y-2">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorPanel error={describeApiError(query.error, "load the administrators")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : query.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">This school has no administrators yet. Its first administrator registers with the school&apos;s registration code.</p>
      ) : (
        <>
          <Table className="min-w-[760px]">
            <caption className="sr-only">Administrators of this school</caption>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Password</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="w-12 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.map((admin) => (
                <TableRow key={admin.id}>
                  <TableCell className="font-medium">{admin.name ?? <span className="font-normal text-muted-foreground">Not given</span>}</TableCell>
                  <TableCell className="text-muted-foreground">{admin.email}</TableCell>
                  <TableCell>
                    <AdminActiveBadge active={admin.isActive} />
                  </TableCell>
                  <TableCell className="text-sm">
                    <PasswordCell admin={admin} />
                  </TableCell>
                  <TableCell>{formatDate(admin.createdAt)}</TableCell>
                  <TableCell className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${adminDisplayName(admin)}`}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuLabel>Actions</DropdownMenuLabel>
                        <DropdownMenuItem onSelect={() => setPending({ kind: "details", admin })}>
                          <Eye /> View details
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setPending({ kind: "reset", admin })}>
                          <KeyRound /> Reset password
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {admin.isActive ? (
                          <DropdownMenuItem variant="destructive" onSelect={() => setPending({ kind: "deactivate", admin })}>
                            <PauseCircle /> Deactivate
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem onSelect={() => setPending({ kind: "reactivate", admin })}>
                            <PlayCircle /> Reactivate
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="mt-3 text-xs text-muted-foreground">
            Deactivating or resetting the password of an administrator signs them out on every device. Reactivating one signs nobody out. A reactivated administrator still cannot sign in
            while the school itself is refused (suspended school, or an expired, cancelled or suspended subscription).
          </p>
        </>
      )}
      {pending?.kind === "details" ? <AdminDetailsDialog schoolId={school.id} adminId={pending.admin.id} name={adminDisplayName(pending.admin)} onClose={close} /> : null}
      {pending?.kind === "reset" ? <AdminResetPassword school={school} admin={pending.admin} onClose={close} /> : null}
      {pending && (pending.kind === "deactivate" || pending.kind === "reactivate") ? (
        <AdminStatusConfirm school={school} admin={pending.admin} action={pending.kind} activeAdminCount={activeCount} open onOpenChange={(open) => !open && close()} />
      ) : null}
    </SectionCard>
  )
}
