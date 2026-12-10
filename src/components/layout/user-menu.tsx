"use client"

import { useState } from "react"
import Link from "next/link"
import { useQueryClient } from "@tanstack/react-query"
import { ChevronDown, LoaderCircle, LogOut, Settings } from "lucide-react"
import { toast } from "sonner"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ApiError } from "@/lib/api/client"
import { logoutOwner } from "@/lib/api/auth"
import type { OwnerIdentity } from "@/lib/platform-proxy/session"

const initialsOf = (name: string): string => {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("")
  return letters || "PO"
}

export function UserMenu({ owner }: { owner: OwnerIdentity }) {
  const queryClient = useQueryClient()
  const [signingOut, setSigningOut] = useState(false)

  async function signOut() {
    setSigningOut(true)
    let alreadyEnded = false
    try {
      await logoutOwner()
    } catch (error) {
      if (error instanceof ApiError && error.kind === "unauthorized") {
        // The backend says this session no longer exists: there is nothing left to end.
        alreadyEnded = true
      } else {
        // Do not claim success: the session may still be live.
        toast.error("Could not sign out", { description: error instanceof ApiError ? error.message : "Please try again." })
        setSigningOut(false)
        return
      }
    }
    // Drop everything held in memory for this owner, then leave through a full page load so no router or component state survives either.
    queryClient.clear()
    window.location.assign(alreadyEnded ? "/login?expired=1" : "/login")
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-9 gap-2 px-1.5" aria-label={`Owner menu for ${owner.name}`}>
          <Avatar size="sm">
            <AvatarFallback>{initialsOf(owner.name)}</AvatarFallback>
          </Avatar>
          <span className="hidden max-w-40 truncate text-sm font-medium sm:inline">{owner.name}</span>
          <ChevronDown className="hidden text-muted-foreground sm:block" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{owner.name}</p>
          <p className="truncate text-xs text-muted-foreground">{owner.email}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings">
            <Settings /> Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={signingOut}
          onSelect={(event) => {
            event.preventDefault() // keep the menu open (and the busy state visible) until the backend has answered
            void signOut()
          }}
        >
          {signingOut ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <LogOut aria-hidden="true" />}
          {signingOut ? "Signing out…" : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
