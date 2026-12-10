"use client"

import { useState } from "react"
import { CalendarPlus, Pencil, Plus } from "lucide-react"
import { SectionCard } from "@/components/dashboard/section-card"
import { AccessBadge, SubscriptionBadge } from "@/components/schools/school-badges"
import { SubscriptionDialog, type SubscriptionDialogMode } from "@/components/subscriptions/subscription-dialog"
import { Button } from "@/components/ui/button"
import type { SchoolDetail } from "@/lib/api/schools"
import { accessCodeExplanation } from "@/lib/schools/labels"
import { formatDate } from "@/lib/utils/format"

/** The school's subscription from the details reply, with the three real actions: create (none yet), update, extend. */
export function SchoolSubscriptionSection({ school }: { school: Pick<SchoolDetail, "id" | "name" | "status" | "subscription" | "access"> }) {
  const [mode, setMode] = useState<SubscriptionDialogMode | null>(null)
  const { subscription } = school
  return (
    <SectionCard
      title="Subscription"
      description="Plan and access period"
      action={
        subscription ? (
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setMode("extend")}>
              <CalendarPlus data-icon="inline-start" /> Extend
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setMode("update")}>
              <Pencil data-icon="inline-start" /> Update
            </Button>
          </>
        ) : (
          <Button type="button" size="sm" onClick={() => setMode("create")}>
            <Plus data-icon="inline-start" /> Create subscription
          </Button>
        )
      }
    >
      {subscription ? (
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium text-muted-foreground">Plan</dt>
            <dd className="mt-0.5 font-mono text-xs">{subscription.plan}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted-foreground">Subscription status</dt>
            <dd className="mt-0.5">
              <SubscriptionBadge status={subscription.status} />
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted-foreground">Start date</dt>
            <dd className="mt-0.5 text-sm">
              <time dateTime={subscription.startDate}>{formatDate(subscription.startDate)}</time>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted-foreground">End date</dt>
            <dd className="mt-0.5 text-sm">
              <time dateTime={subscription.endDate}>{formatDate(subscription.endDate)}</time>
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs font-medium text-muted-foreground">School access (as judged by the platform today)</dt>
            <dd className="mt-0.5 flex flex-col items-start gap-1">
              <AccessBadge access={school.access} />
              {school.access.allowed ? null : <span className="text-xs text-muted-foreground">{accessCodeExplanation(school.access.code)}</span>}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">This school has no subscription. The platform does not limit its access by subscription. Create one to set a plan and access period.</p>
      )}
      <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">
        The subscription and the school account are separate. Changing the subscription never suspends or reactivates the school, and suspending the school never changes the subscription.
        Extending a subscription moves its end date only: it does not change the status.
      </p>
      {mode ? <SubscriptionDialog school={school} subscription={subscription} mode={mode} open onOpenChange={(open) => !open && setMode(null)} /> : null}
    </SectionCard>
  )
}
