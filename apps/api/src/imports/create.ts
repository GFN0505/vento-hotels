// imports.statement.create, .mapping and .sources (spec: "Import"): the file is parsed (CSV or the
// first sheet of an .xlsx), kept in the private bucket under imports/{organizationId}/{jobId} with
// its hash (purged after the undo window), and checked against the columns remembered for the
// account or provider. When they match, the preview is ready at once; otherwise the Columns step
// comes first. Saving a mapping replaces the remembered one (audited).
import { createHash } from 'node:crypto'
import {
  bankAccountLabel,
  type CreateImportInput,
  createImportSchema,
  guessBankMapping,
  guessTerminalMapping,
  IMPORT_KINDS,
  type ImportJobView,
  type ImportSources,
  newId,
  type StatementMapping,
  statementMappingSchema,
} from '@vento/shared'
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { signedMonthsOf } from '../bank/months.ts'
import type { Database } from '../db/client.ts'
import { bankAccounts, posTerminals } from '../db/schema/finance.ts'
import { importJobs, importRows, statementMappings } from '../db/schema/matching.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { Reader } from '../folios/context.ts'
import {
  accountsAt,
  accountUses,
  canAccess,
  loadHotel,
  requireImport,
  requireMatchRead,
} from '../matching/context.ts'
import {
  type KindContext,
  missingColumn,
  type Terminal,
  validateRows,
} from '../matching/statements.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { type Access, can } from '../tenancy/access.ts'
import { columnsRequired, importNotFound, importNotReady } from './errors.ts'
import { type Grid, readGrid } from './parse.ts'
import { type JobRow, jobView } from './view.ts'

const ZERO = '00000000-0000-0000-0000-000000000000'
type Db = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute' | 'transaction'>

const sourceKey = (job: Pick<JobRow, 'kind' | 'bankAccountId' | 'provider'>) => ({
  kind: job.kind,
  bankAccountKey: job.bankAccountId ?? ZERO,
  provider: job.kind === 'terminal_report' ? (job.provider ?? '').toLowerCase() : '',
})

export async function importSources(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<ImportSources> {
  requireMatchRead(access)
  const hotel = await loadHotel(db, access, input.propertyId)
  const uses = await accountUses(db, access.organizationId)
  const ids = accountsAt(uses, hotel.id)
  // Stage 5 brick 7: whoever reconciles also imports the company's other naira accounts (the one
  // suppliers are paid from), for their money out.
  if (access.features.includes('finance') && can(access, 'bank.reconcile') && !access.deviceId) {
    const own = await db.execute<{ id: string }>(sql`select id from bank_accounts
      where organization_id = ${access.organizationId}::uuid and entity_id = ${hotel.entityId}::uuid
        and currency = 'NGN' and archived_at is null`)
    for (const row of own.rows) if (!ids.includes(row.id)) ids.push(row.id)
  }
  // One after another: callers may run this inside their transaction (one client).
  const rows = ids.length
    ? await db
        .select()
        .from(bankAccounts)
        .where(
          and(
            eq(bankAccounts.organizationId, access.organizationId),
            isNull(bankAccounts.archivedAt),
          ),
        )
    : []
  const terminals = await db
    .select({ provider: posTerminals.provider, bankAccountId: posTerminals.bankAccountId })
    .from(posTerminals)
    .where(and(eq(posTerminals.propertyId, hotel.id), isNull(posTerminals.archivedAt)))
  const transfer = await db.execute<{
    id: string
  }>(sql`select guest_transfer_account_id as id from payment_method_settings
      where property_id = ${hotel.id}::uuid and method = 'bank_transfer'`)
  const guestAccount = transfer.rows[0]?.id
  const accounts = rows
    .filter((a) => ids.includes(a.id))
    .map((a) => {
      const used = [
        ...(a.id === guestAccount ? ['guest transfers'] : []),
        ...[
          ...new Set(terminals.filter((t) => t.bankAccountId === a.id).map((t) => t.provider)),
        ].map((provider) => `${provider} settlements`),
      ]
      const label = bankAccountLabel(a)
      return {
        id: a.id,
        label: [label, a.currency, used.join(', ')].filter(Boolean).join(' · '),
        short: label,
        currency: a.currency,
      }
    })
  return { accounts, providers: [...new Set(terminals.map((t) => t.provider))].sort() }
}

async function kindContext(
  db: Reader,
  access: Access,
  job: JobRow,
  businessDate: string,
): Promise<KindContext> {
  const terminals = new Map<string, Terminal>()
  if (job.kind === 'terminal_report') {
    const rows = await db
      .select({
        id: posTerminals.id,
        terminalId: posTerminals.terminalId,
        provider: posTerminals.provider,
        propertyId: posTerminals.propertyId,
        hotelName: properties.name,
      })
      .from(posTerminals)
      .innerJoin(properties, eq(properties.id, posTerminals.propertyId))
      .where(eq(posTerminals.organizationId, access.organizationId))
    for (const row of rows) terminals.set(row.terminalId.toUpperCase(), row)
  }
  let currency = 'NGN'
  if (job.bankAccountId) {
    const [account] = await db
      .select({ currency: bankAccounts.currency })
      .from(bankAccounts)
      .where(eq(bankAccounts.id, job.bankAccountId))
    currency = account?.currency ?? 'NGN'
  }
  // Stage 5 brick 7: money out comes in with finance on (NGN accounts: reconciliation is NGN only).
  const debits = access.features.includes('finance') && currency === 'NGN'
  return {
    debits,
    signedMonths: job.bankAccountId
      ? await signedMonthsOf(db, access.organizationId, job.bankAccountId)
      : new Set<string>(),
    businessDate,
    bankAccountId: job.bankAccountId,
    currency,
    provider: job.provider,
    terminals,
    canAccess: (propertyId) => canAccess(access, propertyId),
  }
}

// Validates the file with the mapping and writes the job's rows (replacing any from an earlier try).
async function preview(
  db: Db,
  access: Access,
  job: JobRow,
  grid: Grid,
  mapping: StatementMapping,
  businessDate: string,
) {
  const ctx = await kindContext(db, access, job, businessDate)
  const rows = validateRows(grid, mapping, ctx)
  const prints = rows
    .map((row) => row.normalized?.fingerprint)
    .filter((f): f is string => Boolean(f))
  const existing = prints.length
    ? await db.execute<{ fingerprint: string }>(sql`select fingerprint from statement_lines
        where organization_id = ${access.organizationId}::uuid and status <> 'undone'
          and fingerprint in (${sql.join(
            prints.map((p) => sql`${p}`),
            sql`, `,
          )})`)
    : { rows: [] }
  const known = new Set(existing.rows.map((row) => row.fingerprint))
  const status = (row: (typeof rows)[number]): 'valid' | 'invalid' | 'skipped' | 'duplicate' =>
    row.status === 'valid' && row.normalized && known.has(row.normalized.fingerprint)
      ? 'duplicate'
      : row.status
  const valid = (row: (typeof rows)[number]) => status(row) === 'valid'
  const counts = {
    credits: rows.filter((row) => valid(row) && row.normalized?.direction !== 'out').length,
    moneyOut: rows.filter((row) => valid(row) && row.normalized?.direction === 'out').length,
    debits: rows.filter((row) => row.skippedAs === 'debit').length,
    declined: rows.filter((row) => row.skippedAs === 'declined').length,
    duplicates: rows.filter((row) => status(row) === 'duplicate').length,
  }
  const errorCount = rows.filter((row) => row.status === 'invalid').length
  return db.transaction(async (tx) => {
    await tx.delete(importRows).where(eq(importRows.jobId, job.id))
    for (let i = 0; i < rows.length; i += 500) {
      await tx.insert(importRows).values(
        rows.slice(i, i + 500).map((row) => ({
          organizationId: access.organizationId,
          jobId: job.id,
          rowNumber: row.rowNumber,
          raw: row.raw,
          normalized: row.normalized,
          status: status(row),
          errors: row.errors.length ? row.errors : null,
        })),
      )
    }
    const [updated] = await tx
      .update(importJobs)
      .set({
        status: 'previewed',
        mapping,
        rowCount: rows.length,
        validCount: counts.credits + counts.moneyOut,
        errorCount,
        counts,
      })
      .where(eq(importJobs.id, job.id))
      .returning()
    if (!updated) throw importNotFound()
    return updated
  })
}

async function rememberedMapping(db: Reader, access: Access, job: JobRow) {
  const key = sourceKey(job)
  const [row] = await db
    .select()
    .from(statementMappings)
    .where(
      and(
        eq(statementMappings.organizationId, access.organizationId),
        eq(statementMappings.kind, key.kind),
        eq(statementMappings.bankAccountKey, key.bankAccountKey),
        eq(statementMappings.provider, key.provider),
      ),
    )
  return row
}

const sameHeaders = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((h, i) => h === [...b].sort()[i])

async function duplicateOf(db: Reader, access: Access, job: JobRow) {
  const [row] = await db
    .select({ at: importJobs.appliedAt, byName: importJobs.createdByName })
    .from(importJobs)
    .where(
      and(
        eq(importJobs.organizationId, access.organizationId),
        eq(importJobs.kind, job.kind),
        eq(importJobs.fileHash, job.fileHash),
        eq(importJobs.status, 'applied'),
        ne(importJobs.id, job.id),
        job.bankAccountId
          ? eq(importJobs.bankAccountId, job.bankAccountId)
          : eq(importJobs.provider, job.provider ?? ''),
      ),
    )
    .orderBy(desc(importJobs.appliedAt))
    .limit(1)
  return row?.at ? { at: row.at.toISOString(), byName: row.byName } : null
}

export async function withDuplicate(
  db: Reader,
  access: Access,
  job: JobRow,
): Promise<ImportJobView> {
  return { ...(await jobView(db, access, job)), duplicateOf: await duplicateOf(db, access, job) }
}

export async function createImport(
  db: Db,
  access: Access,
  storage: StorageProvider | undefined,
  raw: CreateImportInput,
): Promise<ImportJobView> {
  requireImport(access)
  const input = createImportSchema.parse(raw)
  const hotel = await loadHotel(db, access, input.propertyId, { write: true })
  const sources = await importSources(db, access, { propertyId: hotel.id })
  if (
    input.kind === 'bank_statement' &&
    !sources.accounts.some((a) => a.id === input.bankAccountId)
  ) {
    throw columnsRequired('the account', 'bankAccountId')
  }
  const provider = sources.providers.find((p) => p.toLowerCase() === input.provider?.toLowerCase())
  if (input.kind === 'terminal_report' && !provider)
    throw columnsRequired('the provider', 'provider')
  const bytes = Buffer.from(input.content, 'base64')
  const grid = readGrid(input.fileName, bytes)
  const id = newId()
  const fileHash = createHash('sha256').update(bytes).digest('hex')
  const fileKey = storage ? `imports/${access.organizationId}/${id}` : null
  if (storage && fileKey) await storage.put(fileKey, bytes, 'application/octet-stream')
  const [job] = await db
    .insert(importJobs)
    .values({
      id,
      organizationId: access.organizationId,
      propertyId: hotel.id,
      kind: input.kind,
      bankAccountId: input.kind === 'bank_statement' ? (input.bankAccountId ?? null) : null,
      provider: input.kind === 'terminal_report' ? (provider ?? null) : null,
      fileName: input.fileName,
      fileKey,
      fileHash,
      headers: grid.headers,
      createdByMemberId: access.memberId,
      createdByName: access.userName,
    })
    .returning()
  if (!job) throw importNotFound()
  await recordAudit(db, access, {
    action: 'statement_import.uploaded',
    entityType: 'import_job',
    entityId: job.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      kind: job.kind,
      source: job.provider ?? job.bankAccountId,
      fileHash,
      rows: grid.rows.length,
    },
  })
  const remembered = await rememberedMapping(db, access, job)
  const parsed = remembered ? statementMappingSchema.safeParse(remembered.fields) : null
  if (remembered && parsed?.success && sameHeaders(remembered.headers, grid.headers)) {
    await db.update(importJobs).set({ mappingRemembered: true }).where(eq(importJobs.id, job.id))
    const ready = await preview(
      db,
      access,
      { ...job, mappingRemembered: true },
      grid,
      parsed.data,
      hotel.businessDate,
    )
    return withDuplicate(db, access, ready)
  }
  const samples = grid.rows.slice(0, 5).map((row) => row.cells)
  const firstDate = (header: string | undefined) =>
    samples.map((cells) => (header ? (cells[header] ?? '') : ''))
  const guessed =
    input.kind === 'bank_statement'
      ? guessBankMapping(grid.headers, firstDate(guessBankMapping(grid.headers).date))
      : guessTerminalMapping(grid.headers, firstDate(guessTerminalMapping(grid.headers).dateTime))
  const [updated] = await db
    .update(importJobs)
    .set({ mapping: guessed, headersChanged: Boolean(remembered) })
    .where(eq(importJobs.id, job.id))
    .returning()
  return withDuplicate(db, access, updated ?? job)
}

export async function loadJob(db: Reader, access: Access, jobId: string): Promise<JobRow> {
  const [job] = await db
    .select()
    .from(importJobs)
    .where(
      and(
        eq(importJobs.id, jobId),
        eq(importJobs.organizationId, access.organizationId),
        // Statement imports only: data imports (brick 17) have their own procedures.
        inArray(importJobs.kind, IMPORT_KINDS),
      ),
    )
  if (!job || !canAccess(access, job.propertyId)) throw importNotFound()
  return job
}

export async function saveMapping(
  db: Db,
  access: Access,
  input: { jobId: string; mapping: StatementMapping; content: string },
): Promise<ImportJobView> {
  requireImport(access)
  const job = await loadJob(db, access, input.jobId)
  if (job.status !== 'uploaded' && job.status !== 'previewed') throw importNotReady()
  const mapping = statementMappingSchema.parse(input.mapping)
  if ((mapping.kind === 'bank_statement') !== (job.kind === 'bank_statement'))
    throw importNotReady()
  const missing = missingColumn(mapping, job.headers)
  if (missing) throw columnsRequired(missing, missing)
  const bytes = Buffer.from(input.content, 'base64')
  if (createHash('sha256').update(bytes).digest('hex') !== job.fileHash) throw importNotFound()
  const grid = readGrid(job.fileName, bytes)
  const hotel = await loadHotel(db, access, job.propertyId, { write: true })
  const before = await rememberedMapping(db, access, job)
  const key = sourceKey(job)
  await db.transaction(async (tx) => {
    await tx
      .insert(statementMappings)
      .values({
        organizationId: access.organizationId,
        ...key,
        headers: job.headers,
        fields: mapping,
      })
      .onConflictDoUpdate({
        target: [
          statementMappings.organizationId,
          statementMappings.kind,
          statementMappings.bankAccountKey,
          statementMappings.provider,
        ],
        set: { headers: job.headers, fields: mapping, updatedAt: new Date() },
      })
    await recordAudit(tx, access, {
      action: 'statement_mapping.saved',
      entityType: 'statement_mapping',
      entityId: job.bankAccountId ?? null,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: before ? { headers: before.headers, fields: before.fields } : null,
      after: { source: job.provider ?? job.bankAccountId, headers: job.headers, fields: mapping },
    })
  })
  const ready = await preview(db, access, job, grid, mapping, hotel.businessDate)
  return withDuplicate(db, access, ready)
}
