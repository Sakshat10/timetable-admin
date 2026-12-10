// The portal's security response headers. Pure functions (no Next.js imports) so the policy is unit-tested; next.config.ts applies them to every route.
//
// Why a STATIC Content-Security-Policy and not a per-request nonce (Next.js's recommended strict form): this app uses Cache Components, so each page's shell
// (including the inline scripts Next.js stamps into it) is prerendered at build time, before a request, and so a nonce, exists. A nonce policy sent with such a
// page blocks every script it did not stamp, and the page never hydrates. This was measured on this app's production build: /login (static) had 0 of 28 <script> tags
// nonced, and a dashboard page (partial prerender) 7 of 22. Next.js documents the same incompatibility. So script-src allows 'unsafe-inline' and every OTHER
// protection stays strict.
//
// What the policy still guarantees: no script, style, font, image, frame, form post or fetch to any origin but this one (so an injected <script src=...>, an image or
// fetch beacon, or a rogue form cannot reach an attacker); no eval in production; no plugins; no <base> hijack; and no framing at all. What it does NOT stop: an
// inline <script> that an attacker manages to inject into the page itself. The portal renders data through React (escaped), puts no HTML from the API into the page,
// and keeps the session in an HttpOnly cookie, so the remaining exposure is an unknown XSS bug, not a known one.
//
// Everything the portal loads is same-origin: Next.js bundles, the compiled stylesheet, `next/font` files (self-hosted at build time, not fetched from Google at run
// time), the favicon and inline SVG, and `fetch` to its own /api/platform/* (the same-origin proxy). Inline <style> is needed for the charts' colour variables.

export interface SecurityHeaderOptions {
  /** `next dev` only. React's development build needs `eval` to rebuild server stacks in the browser. Production never gets it. */
  development?: boolean
}

export function buildContentSecurityPolicy({ development = false }: SecurityHeaderOptions = {}): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Clickjacking: nothing may frame the owner console. `X-Frame-Options: DENY` says the same to browsers that predate CSP.
    "frame-ancestors 'none'",
  ].join("; ")
}

export function securityHeaders(options: SecurityHeaderOptions = {}): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: buildContentSecurityPolicy(options) },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ]
}
