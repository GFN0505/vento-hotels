// One posting as the folio page shows it, for a command's answer.
import type { PostingView } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { folioPostings, folios } from '../db/schema/folios.ts'
import { properties } from '../db/schema/tenancy.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import type { Reader } from './context.ts'
import { postingNotFound } from './errors.ts'
import { onOpenShift, postingViews } from './views.ts'

export async function getPostingView(
  db: Reader,
  access: Access,
  postingId: string,
): Promise<PostingView> {
  const [row] = await db
    .select({ posting: folioPostings, folio: folios, businessDate: properties.businessDate })
    .from(folioPostings)
    .innerJoin(folios, eq(folios.id, folioPostings.folioId))
    .innerJoin(properties, eq(properties.id, folioPostings.propertyId))
    .where(
      and(
        eq(folioPostings.id, postingId),
        eq(folioPostings.organizationId, access.organizationId),
        scopeToProperties(access, folioPostings.propertyId),
      ),
    )
  if (!row) throw postingNotFound()
  const others = await db.select().from(folios).where(eq(folios.stayId, row.folio.stayId))
  // A group's master folio on the same stay isn't a move target (decision 0038).
  const other = others.find(
    (f) => f.id !== row.folio.id && f.letter !== 'M' && row.folio.letter !== 'M',
  )
  const [view] = await postingViews(
    db,
    [row.posting],
    {
      access,
      businessDate: row.businessDate,
      folio: row.folio,
      otherOpen: other?.status === 'open',
      openShiftPayments: await onOpenShift(
        db,
        row.posting.paymentId ? [row.posting.paymentId] : [],
      ),
    },
    new Map(others.map((f) => [f.id, f.letter])),
  )
  if (!view) throw postingNotFound()
  return view
}
