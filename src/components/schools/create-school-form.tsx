"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { LoaderCircle, TriangleAlert } from "lucide-react"
import { AdministratorFields, SchoolInfoFields, SubscriptionFields } from "@/components/schools/create-school-fields"
import { CreatedSchoolResult } from "@/components/schools/created-school-result"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ApiError } from "@/lib/api/client"
import { schoolsApi, type CreatedSchool } from "@/lib/api/schools"
import { addDaysUtc, todayUtcIso } from "@/lib/schools/dates"
import { describeApiError } from "@/lib/schools/labels"
import { AFTER_SCHOOL_CHANGE, invalidateOwnerData } from "@/lib/schools/query"
import { backendFieldErrors, makeCreateSchoolSchema, toCreateSchoolRequest, type CreateSchoolFormValues } from "@/lib/validations/platform-school"

function Section({ step, title, description, children }: { step: number; title: string; description: string; children: React.ReactNode }) {
  return (
    <Card className="shadow-xs">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          <span className="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground" aria-hidden="true">
            {step}
          </span>
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

const emptyValues = (today: string): CreateSchoolFormValues => ({
  schoolName: "",
  shortCode: "",
  schoolType: undefined as unknown as CreateSchoolFormValues["schoolType"],
  adminName: "",
  adminEmail: "",
  subscriptionPlan: "",
  subscriptionStatus: "TRIAL",
  subscriptionStartDate: today,
  subscriptionEndDate: addDaysUtc(today, 14),
})

interface FormProblem {
  title: string
  detail: string
}

/**
 * Creates a school through POST /api/platform/schools (the backend generates the school UUID and the temporary password).
 *
 * The temporary password is the one secret in this app. It exists only in `created`, this component's state: it is NOT put in a React Query cache (creation is a
 * plain request, not a query or mutation, so no cache entry is made), not in storage, not in the URL, not in a log, and it is dropped when the owner finishes, starts
 * another school, or leaves the page. A reload starts with an empty form and sends nothing.
 */
export function CreateSchoolForm() {
  // Computed once at mount (this page renders inside <Suspense>, so "now" is not baked into prerendered HTML).
  const [today] = useState(() => todayUtcIso())
  const schema = useMemo(() => makeCreateSchoolSchema(today), [today])
  const form = useForm<CreateSchoolFormValues>({ resolver: zodResolver(schema), defaultValues: emptyValues(today) })
  const queryClient = useQueryClient()
  const router = useRouter()
  const [created, setCreated] = useState<CreatedSchool | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [problem, setProblem] = useState<FormProblem | null>(null)
  // A second click, a second Enter or a double-tap must not send a second request while the first is in flight (state updates are asynchronous; a ref is not).
  const inFlight = useRef(false)

  // Drop the credentials when the page is left. (With Cache Components a hidden route keeps its state, but its effects are cleaned up.)
  useEffect(() => () => setCreated(null), [])

  async function onSubmit(values: CreateSchoolFormValues) {
    if (inFlight.current) return
    inFlight.current = true
    setSubmitting(true)
    setProblem(null)
    try {
      const result = await schoolsApi.create(toCreateSchoolRequest(values))
      setCreated(result)
      void invalidateOwnerData(queryClient, AFTER_SCHOOL_CHANGE)
    } catch (error) {
      setProblem(handleFailure(error))
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  /** Turns a failure into field errors and a summary. Never includes request data (the backend does not echo it, and neither does this). */
  function handleFailure(error: unknown): FormProblem {
    if (error instanceof ApiError) {
      if (error.kind === "validation") {
        const byField = backendFieldErrors(error.fieldErrors)
        for (const [field, message] of Object.entries(byField)) form.setError(field as keyof CreateSchoolFormValues, { type: "server", message })
        return { title: "The backend rejected some of these values", detail: Object.keys(byField).length > 0 ? "Fix the highlighted fields and submit again." : error.message }
      }
      if (error.kind === "conflict") {
        // The only unique value a creation can collide on is the school code.
        form.setError("shortCode", { type: "server", message: error.message })
        return { title: "That short code is already in use", detail: `The backend says: ${error.message}. Choose a different short code. No school was created.` }
      }
      if (error.kind === "forbidden" || error.kind === "rate-limited") {
        const described = describeApiError(error, "create the school")
        return { title: described.title, detail: `${described.detail} No school was created.` }
      }
      if (error.kind === "unauthorized") return { title: "Your session has ended", detail: "Sign in again, then create the school." }
    }
    // The request may or may not have reached the backend's database: be honest about it rather than saying it failed.
    return {
      title: "We could not confirm whether the school was created",
      detail:
        "The reply did not arrive or could not be understood. Before submitting again, look for this school in the Schools list. If it was created, its temporary password cannot be shown again. " +
        "Submitting the same short code a second time is refused as a duplicate, so a repeat cannot create a second school.",
    }
  }

  function startAnother() {
    setCreated(null)
    setProblem(null)
    form.reset(emptyValues(today))
  }

  function leave(href: string) {
    setCreated(null)
    form.reset(emptyValues(today))
    router.push(href)
  }

  if (created) return <CreatedSchoolResult created={created} onCreateAnother={startAnother} onLeave={leave} />

  return (
    <form onSubmit={(event) => void form.handleSubmit(onSubmit)(event)} noValidate className="space-y-4" aria-busy={submitting}>
      {problem ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">{problem.title}</p>
            <p>{problem.detail}</p>
          </div>
        </div>
      ) : null}
      <fieldset disabled={submitting} className="space-y-4">
        <legend className="sr-only">New school</legend>
        <Section step={1} title="School information" description="How the school is identified on the platform. Its UUID is generated for you.">
          <SchoolInfoFields form={form} />
        </Section>
        <Section step={2} title="Initial administrator" description="The person who will receive the school's first login.">
          <AdministratorFields form={form} />
        </Section>
        <Section step={3} title="Subscription" description="Plan and access period.">
          <SubscriptionFields form={form} />
        </Section>
      </fieldset>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button asChild variant="outline">
          <Link href="/schools">Cancel</Link>
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? <LoaderCircle className="animate-spin" data-icon="inline-start" aria-hidden="true" /> : null}
          {submitting ? "Creating school…" : "Create School"}
        </Button>
      </div>
      <p className="text-right text-xs text-muted-foreground">A temporary password is generated for the administrator and shown once, after the school is created.</p>
    </form>
  )
}
