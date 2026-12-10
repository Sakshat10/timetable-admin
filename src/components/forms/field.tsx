import { Label } from "@/components/ui/label"

/** Label + control slot + error/hint text. The control must set `id`, `aria-invalid` and `aria-describedby` itself. */
export function Field({
  id,
  label,
  error,
  hint,
  labelAction,
  children,
}: {
  id: string
  label: string
  error?: string
  hint?: string
  labelAction?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        {labelAction}
      </div>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export const describedBy = (id: string, error?: string, hint?: string): string | undefined =>
  error ? `${id}-error` : hint ? `${id}-hint` : undefined
