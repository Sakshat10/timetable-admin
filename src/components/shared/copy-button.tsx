"use client"

import { useState } from "react"
import { Check, Copy } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"

/** Copies `value` to the clipboard. `label` names what is copied, for the accessible name and the toast. */
export function CopyButton({
  value,
  label,
  variant = "outline",
  size = "sm",
  children,
}: {
  value: string
  label: string
  variant?: "outline" | "ghost" | "secondary" | "default"
  size?: "sm" | "default" | "icon-sm"
  children?: React.ReactNode
}) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      toast.success(`${label} copied`)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error(`Could not copy ${label.toLowerCase()}`, { description: "Clipboard access was denied by the browser." })
    }
  }

  return (
    <Button type="button" variant={variant} size={size} onClick={copy} aria-label={children ? undefined : `Copy ${label}`}>
      {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
      {children}
    </Button>
  )
}
