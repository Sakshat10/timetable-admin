import { handlePlatformProxy } from "@/lib/platform-proxy/handler"

// Same-origin proxy to the backend's /api/platform/* (see src/lib/platform-proxy/handler.ts for the rules it enforces). Route Handlers other than GET are never
// cached; the GET handler reads request data, so it runs at request time, and every response it returns is `Cache-Control: no-store` regardless.
// Next 16: `params` is a Promise.

type Context = { params: Promise<{ path?: string[] }> }

async function proxy(request: Request, { params }: Context): Promise<Response> {
  const { path } = await params
  return handlePlatformProxy(request, path, { env: process.env })
}

export const GET = proxy
export const POST = proxy
export const PUT = proxy
export const PATCH = proxy
export const DELETE = proxy
