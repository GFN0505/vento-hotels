// The review email's "Don't send me review requests" link: /api/messages/opt-out/<message>.<sig>.
// Opening it shows one button (mail scanners open links, so the GET changes nothing); pressing it
// opts the guest out. The signed message id is the only key.
import { eq } from 'drizzle-orm'
import type { Context } from 'hono'
import { guestMessages } from '../db/schema/guest-messages.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { MessageDeps } from './context.ts'
import { messageOfLink, optOut } from './opt-out.ts'

// The page's colours, light and dark, as variables in one place (no app tokens on this bare page).
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>:root{--text:#1c1917;--bg:#fafaf9;--accent:#0f766e;--on-accent:#fff}@media(prefers-color-scheme:dark){:root{--text:#f5f5f4;--bg:#1c1917;--accent:#14b8a6;--on-accent:#042f2e}}body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.25rem;color:var(--text);background:var(--bg)}button{font:inherit;font-weight:600;min-height:44px;padding:0 1.25rem;border-radius:8px;border:0;background:var(--accent);color:var(--on-accent);cursor:pointer}</style></head><body><main><h1 style="font-size:1.25rem">${escapeHtml(title)}</h1>${body}</main></body></html>`
}

async function messageOf(deps: MessageDeps, token: string) {
  const id = messageOfLink(deps.messages, token)
  if (!id) return null
  const [row] = await deps.db
    .select({
      organizationId: guestMessages.organizationId,
      guestId: guestMessages.guestId,
      hotel: properties.name,
    })
    .from(guestMessages)
    .innerJoin(properties, eq(properties.id, guestMessages.propertyId))
    .where(eq(guestMessages.id, id))
  return row ?? null
}

const notFound = (c: Context) =>
  c.html(page('This link has expired', '<p>Reply to the email and the hotel will help.</p>'), 404)

export function optOutPage(deps: MessageDeps) {
  return async (c: Context) => {
    const token = c.req.param('token') ?? ''
    const row = await messageOf(deps, token)
    if (!row) return notFound(c)
    return c.html(
      page(
        `Stop review requests from ${row.hotel}?`,
        `<p>You'll still get your booking confirmations and reminders.</p><form method="post"><button type="submit">Stop review requests</button></form>`,
      ),
    )
  }
}

export function optOutSubmit(deps: MessageDeps) {
  return async (c: Context) => {
    const token = c.req.param('token') ?? ''
    const row = await messageOf(deps, token)
    if (!row) return notFound(c)
    await optOut(deps.db, {
      guestIds: [{ organizationId: row.organizationId, guestId: row.guestId }],
      how: "Email link: Don't send me review requests",
    })
    return c.html(
      page('Done', `<p>${escapeHtml(row.hotel)} won't send you review requests any more.</p>`),
    )
  }
}
