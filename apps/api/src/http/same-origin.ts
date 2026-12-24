// Cross-site request forgery guard for the two RPC endpoints (/rpc and /admin-rpc). Cookies are
// SameSite=Lax, which still lets other pages on the same site (other subdomains, other local ports)
// post with them, and a browser sends a text/plain or form post from any page without asking the
// server first. So a write must come from the app's own origin, as the browser says in Origin and
// Sec-Fetch-Site, and carry JSON (or a multipart upload, only where a path takes a file).
import type { MiddlewareHandler } from 'hono'

export function sameOriginOnly(
  origin: string,
  options: { multipart?: (path: string) => boolean } = {},
): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method === 'GET' || c.req.method === 'HEAD' || c.req.method === 'OPTIONS') {
      return next()
    }
    // No Origin is refused too: browsers always send one on a POST, and nothing but Vento's own
    // pages (and tests that set it) calls these endpoints; a script would need a session anyway.
    const site = c.req.header('sec-fetch-site')
    if (c.req.header('origin') !== origin || (site && site !== 'same-origin')) {
      return c.json({ message: 'Requests come only from Vento’s own pages.' }, 403)
    }
    const type = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase()
    const json = type === 'application/json'
    const upload = type === 'multipart/form-data' && (options.multipart?.(c.req.path) ?? false)
    if (!json && !upload) return c.json({ message: 'Send JSON.' }, 415)
    return next()
  }
}
