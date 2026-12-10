// A request deadline built from AbortController + setTimeout rather than AbortSignal.timeout(): under Cache Components Next.js treats AbortSignal.timeout() as a
// read of the current time ("unstable value Date.now() while prerendering") and reports it as an error in development for every page that checks the session.

export interface Deadline {
  signal: AbortSignal
  /** Always call this when the request (including reading its body) is finished. */
  clear: () => void
}

export function deadline(ms: number): Deadline {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")), ms)
  return { signal: controller.signal, clear: () => clearTimeout(timer) }
}
