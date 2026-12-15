// imports.undo (spec: "Undo import"): within 24 hours, with a reason. Refused while one of its lines
// has a match or set aside a person made, or an automatic match of its lines let a guest check out.
// Otherwise, in one transaction, its automatic matches and set asides are released (facts, not
// exceptions) and its lines become `undone`; the file is purged with the others.
import { clockAt, IMPORT_UNDO_HOURS, type ImportJobView } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { monthSigned } from '../bank/errors.ts'
import type { Database } from '../db/client.ts'
import { importJobs, importRows, statementLines } from '../db/schema/matching.ts'
import { holdStay } from '../folios/context.ts'
import { loadHotel, requireImport } from '../matching/context.ts'
import { possessive } from '../matching/errors.ts'
import { releaseSetAside } from '../matching/set-aside.ts'
import { releaseMatch } from '../matching/unmatch.ts'
import type { Access } from '../tenancy/access.ts'
import { loadJob, withDuplicate } from './create.ts'
import { importClosed, importNotReady, undoBlocked, undoExpired } from './errors.ts'

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'execute' | 'transaction'>
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

type Hold = {
  match_id: string | null
  set_aside_id: string | null
  how: string | null
  auto: boolean | null
  by_name: string
  guest: string | null
  checked_out: boolean
}

async function holds(tx: Tx, jobId: string) {
  return tx
    .execute<Hold>(sql`
      select m.id as match_id, null as set_aside_id, m.how::text as how, null as auto, m.by_name,
        concat_ws(' ', g.title, g.first_name, g.last_name) as guest,
        (s.status = 'checked_out' and not exists (select 1 from payment_confirmations c where c.payment_id = p.id)) as checked_out
      from statement_lines l
      join payment_match_lines ml on ml.statement_line_id = l.id and ml.released_at is null
      join payment_matches m on m.id = ml.match_id
      join payments p on p.id = m.payment_id
      join folios f on f.id = p.folio_id
      join stays s on s.id = f.stay_id
      join guests g on g.id = s.guest_id
      where l.import_job_id = ${jobId}::uuid
      union all
      select null, a.id, null, a.auto, a.by_name, null, false
      from statement_line_set_asides a
      join statement_lines l on l.id = a.statement_line_id
      where a.released_at is null and (l.import_job_id = ${jobId}::uuid or (a.import_job_id = ${jobId}::uuid and a.auto))`)
    .then((r) => r.rows)
}

function blockers(rows: Hold[]): string[] {
  return rows.flatMap((row) => {
    if (row.match_id && row.how !== 'auto') {
      return [
        `${possessive(row.guest ?? 'a guest')} match was ${row.how === 'accepted' ? 'accepted' : 'made'} by ${row.by_name}.`,
      ]
    }
    if (row.match_id && row.checked_out)
      return [`${row.guest ?? 'A guest'} checked out on its match.`]
    if (row.set_aside_id && !row.auto) return [`a line was set aside by ${row.by_name}.`]
    return []
  })
}

// Brick 12: a line received to a corporate account is a person's action too, so it blocks the undo
// until the receipt is reversed.
async function receiptHolds(tx: Tx, jobId: string): Promise<string[]> {
  const rows = await tx
    .execute<{ by_name: string; account: string }>(sql`
      select r.by_name, a.name as account from city_ledger_receipts r
      join statement_lines l on l.id = r.statement_line_id
      join corporate_accounts a on a.id = r.account_id
      where l.import_job_id = ${jobId}::uuid and r.reversed_at is null`)
    .then((r) => r.rows)
  return rows.map(
    (row) => `a line was received to ${possessive(row.account)} city ledger by ${row.by_name}.`,
  )
}

// Stage 5 brick 7: a debit matched to a bill payment or top-up, or posted as a bank charge, is a
// person's action; and a line in a signed month is locked.
async function debitHolds(tx: Tx, jobId: string): Promise<{ held: string[]; signed: boolean }> {
  const rows = await tx
    .execute<{ by_name: string; kind: string }>(sql`
      select k.by_name, k.kind::text from bank_line_links k
      join statement_lines l on l.id = k.statement_line_id
      where l.import_job_id = ${jobId}::uuid and k.released_at is null`)
    .then((r) => r.rows)
  const signed = await tx.execute<{ signed: boolean }>(sql`
    select exists (select 1 from statement_lines l join bank_reconciliations r
      on r.bank_account_id = l.bank_account_id and r.month = to_char(l.line_date, 'YYYY-MM')
      where l.import_job_id = ${jobId}::uuid) as signed`)
  return {
    held: rows.map((row) =>
      row.kind === 'bank_charge'
        ? `a line was posted as a bank charge by ${row.by_name}.`
        : `a line of money out was matched by ${row.by_name}.`,
    ),
    signed: signed.rows[0]?.signed ?? false,
  }
}

// The import's lines, in the matching lock order: the reservations of the payments matched to
// them, then the lines in id order FOR UPDATE. A match racing the undo either committed before
// (and is seen below, so it blocks or is released) or waits and then finds the line undone.
async function lockLines(tx: Tx, access: Access, jobId: string) {
  const stays = await tx
    .execute<{ stay_id: string }>(sql`
      select distinct f.stay_id from statement_lines l
      join payment_match_lines ml on ml.statement_line_id = l.id and ml.released_at is null
      join payment_matches m on m.id = ml.match_id
      join payments p on p.id = m.payment_id
      join folios f on f.id = p.folio_id
      where l.import_job_id = ${jobId}::uuid
      order by f.stay_id`)
    .then((r) => r.rows)
  for (const row of stays) await holdStay(tx, access, row.stay_id)
  await tx.execute(
    sql`select id from statement_lines where import_job_id = ${jobId}::uuid order by id for update`,
  )
}

export async function undoImport(
  db: Db,
  access: Access,
  input: { idempotencyKey: string; jobId: string; reason: string },
): Promise<ImportJobView> {
  requireImport(access)
  const found = await loadJob(db, access, input.jobId)
  const hotel = await loadHotel(db, access, found.propertyId, { write: true })
  const reason = input.reason.trim()
  const job = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(importJobs)
      .where(eq(importJobs.id, found.id))
      .for('update')
    if (!locked) throw importNotReady()
    if (locked.status === 'undone') return locked
    if (locked.status !== 'applied' || !locked.appliedAt) throw importClosed()
    if (Date.now() - locked.appliedAt.getTime() > IMPORT_UNDO_HOURS * 3600_000) {
      throw undoExpired(
        `${clockAt(locked.appliedAt, hotel.timeZone)} on ${locked.appliedAt.toISOString().slice(0, 10)}`,
      )
    }
    await lockLines(tx, access, locked.id)
    const held = await holds(tx, locked.id)
    const matched = blockers(held)
    const received = await receiptHolds(tx, locked.id)
    const debits = await debitHolds(tx, locked.id)
    if (debits.signed) throw monthSigned()
    const refused = [...matched, ...received, ...debits.held]
    if (refused.length) {
      const words = [...new Set(refused)].join(' ')
      // Say what to do for each kind of hold: unmatch a desk payment, reverse a company receipt.
      const todo = [
        matched.length || debits.held.length ? 'Unmatch it first.' : null,
        received.length ? 'Reverse the receipt first.' : null,
      ]
        .filter(Boolean)
        .join(' ')
      throw undoBlocked(refused.length, `${words.charAt(0).toUpperCase()}${words.slice(1)} ${todo}`)
    }
    let released = 0
    for (const row of held) {
      if (row.match_id) {
        await releaseMatch(tx, access, row.match_id, {
          reason: `Import undone: ${reason}`,
          byImport: true,
        })
        released++
      } else if (row.set_aside_id) {
        await releaseSetAside(tx, access, row.set_aside_id, {
          reason: `Import undone: ${reason}`,
          byImport: true,
          businessDate: hotel.businessDate,
          live: hotel.live,
        })
      }
    }
    const lines = await tx
      .update(statementLines)
      .set({ status: 'undone' })
      .where(
        sql`${statementLines.importJobId} = ${locked.id}::uuid and ${statementLines.status} <> 'undone'`,
      )
      .returning({ id: statementLines.id })
    await tx
      .update(importRows)
      .set({ status: 'undone' })
      .where(sql`${importRows.jobId} = ${locked.id}::uuid and ${importRows.status} = 'applied'`)
    const [undone] = await tx
      .update(importJobs)
      .set({
        status: 'undone',
        undoneAt: new Date(),
        undoReason: reason,
        undoneByName: access.userName,
      })
      .where(eq(importJobs.id, locked.id))
      .returning()
    await recordAudit(tx, access, {
      action: 'statement_import.undone',
      entityType: 'import_job',
      entityId: locked.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason,
      after: { lines: lines.length, matchesReleased: released, importedBy: locked.createdByName },
    })
    return undone ?? locked
  })
  return withDuplicate(db, access, job)
}
