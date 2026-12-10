// Display text for the backend's health statuses. A status this file does not know is shown as the backend sent it, never mapped to something friendlier.

export type HealthTone = "healthy" | "degraded" | "unavailable" | "unknown"

export const healthTone = (status: string): HealthTone => (status === "healthy" || status === "degraded" || status === "unavailable" ? status : "unknown")

export const healthLabel = (status: string): string =>
  status === "healthy" ? "Healthy" : status === "degraded" ? "Degraded" : status === "unavailable" ? "Unavailable" : status.trim() === "" ? "Unknown" : status.charAt(0).toUpperCase() + status.slice(1)

/** One sentence for the overall status, in terms of what the backend's rule means (it is unavailable only when the database is). */
export function overallExplanation(status: string): string {
  switch (status) {
    case "healthy":
      return "Every check the platform API runs is passing."
    case "degraded":
      return "The platform is running, but at least one check is not healthy. See the components below."
    case "unavailable":
      return "The database is not answering, so schools cannot rely on the platform."
    default:
      return "The platform API reported a status this console does not recognise."
  }
}

/** Process uptime from whole seconds: "45s", "12m", "3h 5m", "2d 4h". The backend's own uptimeSeconds; no percentage is ever shown. */
export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—"
  if (seconds < 60) return `${Math.floor(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  const days = Math.floor(hours / 24)
  return `${days}d ${hours % 24}h`
}

export const formatLatency = (ms: number | undefined): string => (ms === undefined ? "—" : `${Math.round(ms)} ms`)
