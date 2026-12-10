"use client"

import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { LoaderCircle, LogOut } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ApiError } from "@/lib/api/client"
import { logoutOwner } from "@/lib/api/auth"

/**
 * Sign out from a screen that has no owner menu (the forced password change). Same rules as the menu: do not claim success unless the backend confirmed it (a 401
 * means there is nothing left to end), then drop everything held in memory and leave through a full page load.
 */
export function SignOutButton() {
  const queryClient = useQueryClient()
  const [signingOut, setSigningOut] = useState(false)

  async function signOut() {
    setSigningOut(true)
    let alreadyEnded = false
    try {
      await logoutOwner()
    } catch (error) {
      if (error instanceof ApiError && error.kind === "unauthorized") {
        alreadyEnded = true
      } else {
        toast.error("Could not sign out", { description: error instanceof ApiError ? error.message : "Please try again." })
        setSigningOut(false)
        return
      }
    }
    queryClient.clear()
    window.location.assign(alreadyEnded ? "/login?expired=1" : "/login")
  }

  return (
    <Button type="button" variant="ghost" size="sm" onClick={() => void signOut()} disabled={signingOut}>
      {signingOut ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <LogOut aria-hidden="true" />}
      {signingOut ? "Signing out…" : "Sign out"}
    </Button>
  )
}
