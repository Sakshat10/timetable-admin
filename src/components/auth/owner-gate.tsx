import { redirect } from "next/navigation"
import { gateOutcome } from "@/lib/auth/gate"
import { getOwnerSession } from "@/lib/auth/session"

/**
 * Renders `children` ONLY for an owner the backend has just confirmed (GET /api/platform/auth/me), and emits nothing otherwise.
 *
 * Why a gate on the page as well as the dashboard layout: a layout and its page render in parallel and are streamed together, so a layout that redirects does not
 * stop the page's own output from being produced and sent first. Wrapping every page that shows real school data in this gate means that, for a missing, expired or
 * revoked session, the page's content (headings, controls, anything) is never part of the response at all. The session check is the same `React.cache`d call the
 * layout makes, so it costs one backend request per page load, not two.
 *
 * It must sit inside a <Suspense> boundary (it reads the request cookie). It holds no school data: the pages below it load that in the browser, through the
 * same-origin proxy, with the owner cookie the backend re-checks on every call.
 */
export async function OwnerGate({ children }: { children: React.ReactNode }) {
  const outcome = gateOutcome(await getOwnerSession())
  if (outcome === "login") redirect("/login")
  // A recovered owner must set a new password first: nothing of this page is rendered for them.
  if (outcome === "change-password") redirect("/change-password")
  // "hold": the backend could not answer. The layout shows the "not reachable" screen; nothing of this page is rendered either.
  if (outcome === "hold") return null
  return <>{children}</>
}
