"use client"

import { LoaderCircle, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { ErrorDescription } from "@/lib/schools/labels"

/** A failed load: what happened in words, and a Retry button when trying again can help. */
export function ErrorPanel({ error, onRetry, retrying = false }: { error: ErrorDescription; onRetry?: () => void; retrying?: boolean }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <TriangleAlert className="size-5" aria-hidden="true" />
      </span>
      <p className="text-sm font-medium">{error.title}</p>
      <p className="max-w-md text-sm text-muted-foreground">{error.detail}</p>
      {error.retryable && onRetry ? (
        <Button type="button" variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          {retrying ? <LoaderCircle className="animate-spin" data-icon="inline-start" aria-hidden="true" /> : null}
          {retrying ? "Retrying…" : "Try again"}
        </Button>
      ) : null}
    </div>
  )
}
