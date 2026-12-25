// A company's Paystack connection (spec: "Connection"), read and changed through one of its hotels
// like bank accounts: readers of Settings › Payments see it; changing it needs finance.setup, a
// personal sign-in (PIN sessions never have finance.setup) and every active hotel of the company
// within access. The secret key is checked with Paystack, sealed, and never returned, logged or
// audited ("key ending 4f2a" only). On a live company every change is setup changed, and connect,
// change key and disconnect email the owners at once.

import { ORPCError } from '@orpc/server'
import {
  type AddFeeRateInput,
  addFeeRateSchema,
  bankAccountLabel,
  type ConnectPaystackInput,
  connectPaystackSchema,
  type FeePayer,
  modeOfKey,
  PAYSTACK_DEFAULT_RATE,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { members, users } from '../db/schema/auth.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import {
  type ConnectionRow,
  paymentProviderConnections,
  paymentProviderFeeRates,
} from '../db/schema/paystack.ts'
import { securityAlert } from '../email/vento.ts'
import { companyRule } from '../finance/bank-accounts.ts'
import {
  clockIn,
  type Hotel,
  loadHotel,
  lockKey,
  requireFinanceSetup,
  type Tx,
} from '../finance/context.ts'
import { logger } from '../observability/log.ts'
import { ProviderError } from '../providers/payments.ts'
import type { Access } from '../tenancy/access.ts'
import { activeConnection, type PaystackDeps } from './context.ts'
import {
  alreadyConnected,
  disconnectWaiting,
  keyRejected,
  notConnected,
  outOfAccess,
  testKeyOnLive,
  unavailable,
} from './errors.ts'
import { paystackCard, waitingOn } from './read-connection.ts'
import { newWebhookToken, sealSecret } from './secrets.ts'
import { paystackOn } from './switch.ts'

type Company = { hotel: Hotel; live: Hotel[]; earliest: string }

// The hotel held, the company's rule checked, the company's Paystack serialised.
async function holdCompany(tx: Tx, access: Access, propertyId: string): Promise<Company> {
  const hotel = await loadHotel(tx, access, propertyId, { hold: true })
  const rule = await companyRule(tx, access, hotel.entityId)
  if (!rule.canEdit) throw outOfAccess(hotel.entityName)
  await lockKey(tx, `paystack:${hotel.entityId}`)
  // Dates as YYYY-MM-DD sort as text.
  const earliest =
    [hotel.businessDate, ...rule.hotels.map((h) => h.businessDate)].sort()[0] ?? hotel.businessDate
  return { hotel, live: rule.live, earliest }
}

async function lockConnection(tx: Tx, access: Access, hotel: Hotel): Promise<ConnectionRow> {
  const [row] = await tx
    .select()
    .from(paymentProviderConnections)
    .where(
      and(
        eq(paymentProviderConnections.organizationId, access.organizationId),
        eq(paymentProviderConnections.entityId, hotel.entityId),
        eq(paymentProviderConnections.status, 'active'),
      ),
    )
    .for('update')
  if (!row) throw notConnected()
  return row
}

// One of the company's active NGN accounts.
async function paysInto(tx: Tx, access: Access, hotel: Hotel, id: string) {
  const [account] = await tx
    .select()
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.id, id),
        eq(bankAccounts.organizationId, access.organizationId),
        eq(bankAccounts.entityId, hotel.entityId),
        eq(bankAccounts.currency, 'NGN'),
      ),
    )
  if (!account || account.archivedAt) {
    throw new ORPCError('BAD_REQUEST', {
      message: `Choose one of ${hotel.entityName}'s naira accounts for Paystack to pay into.`,
      data: { code: 'BANK_ACCOUNT_NOT_FOUND', field: 'paysIntoBankAccountId' },
    })
  }
  return account
}

// Checks a pasted key with Paystack, outside any transaction (no lock waits on the network).
async function checkKey(deps: PaystackDeps, secretKey: string) {
  try {
    const provider = deps.payments.providers({ kind: 'paystack', secretKey, connectionId: null })
    return await provider.verifyKey()
  } catch (error) {
    if (error instanceof ProviderError && error.code === 'key_rejected') throw keyRejected()
    if (error instanceof ProviderError) throw unavailable()
    throw error
  }
}

const liveFlags = (live: Hotel[]) =>
  live.length > 0
    ? { liveProperty: true, exception: 'setup_changed', liveHotelIds: live.map((h) => h.id) }
    : { liveProperty: false }

const describeRow = (row: ConnectionRow) => ({
  connectionId: row.id,
  company: row.entityId,
  mode: row.mode,
  provider: row.provider,
  businessName: row.businessName,
  keyEnding: row.keyLast4,
})

type Notice = { company: string; businessName: string; what: 'changed' | 'disconnected' }

async function audit(
  tx: Tx,
  access: Access,
  company: Company,
  action: string,
  body: { before?: unknown; after: Record<string, unknown>; reason?: string | null },
) {
  await recordAudit(tx, access, {
    action: `paystack.${action}`,
    entityType: 'payment_provider_connection',
    entityId: String(body.after.connectionId ?? ''),
    propertyId: company.hotel.id,
    businessDate: company.hotel.businessDate,
    reason: body.reason ?? null,
    before: body.before ?? null,
    after: { ...body.after, entityName: company.hotel.entityName, ...liveFlags(company.live) },
  })
}

// The owners' email after the change commits (queued and retried in production).
async function notifyOwners(deps: PaystackDeps, access: Access, hotel: Hotel, notice: Notice) {
  const recipients = await deps.db
    .select({ email: users.email })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.organizationId, access.organizationId),
        inArray(members.role, ['owner', 'group_admin']),
      ),
    )
  const first = access.userName.split(' ')[0] ?? access.userName
  const at = clockIn(hotel.timeZone)
  const call = `If you didn't expect this, call ${first} now.`
  const said =
    notice.what === 'disconnected'
      ? `${notice.company}'s Paystack account was disconnected by ${access.userName} at ${at}. The desk now records transfers with a reference.`
      : `${notice.company}'s Paystack account was changed by ${access.userName} at ${at}. Guests' transfers now go to the Paystack account of '${notice.businessName}'.`
  // A security alert: from Vento on the shared address, never the hotel (owner, decision 0049).
  const message = securityAlert({
    subject: `Paystack ${notice.what} for ${notice.company}`,
    text: `${said} ${call}`,
    title: notice.what === 'disconnected' ? 'Paystack disconnected' : 'Paystack account changed',
    body: [said],
    rows: [
      { label: 'Company', value: notice.company },
      ...(notice.what === 'disconnected'
        ? [{ label: 'Transfers now', value: 'Recorded at the desk with a reference' }]
        : [{ label: 'Transfers now go to', value: notice.businessName, strong: true }]),
      { label: 'Changed by', value: access.userName },
      { label: 'Time', value: at },
    ],
    button: deps.webOrigin
      ? { label: 'See Payments', url: `${deps.webOrigin}/settings/payments?hotel=${hotel.id}` }
      : null,
    security: call,
  })
  for (const { email } of recipients) {
    try {
      await deps.email.send({ to: email, ...message })
    } catch (error) {
      // Saved and audited; the morning report still shows it.
      logger.error({ err: error }, 'Paystack change email not queued')
    }
  }
}

async function finish(
  deps: PaystackDeps,
  access: Access,
  propertyId: string,
  done: { company: Company; notice: Notice | null },
) {
  if (done.notice && done.company.live.length > 0) {
    await notifyOwners(deps, access, done.company.hotel, done.notice)
  }
  return paystackCard(deps, access, { propertyId })
}

export async function connectPaystack(
  deps: PaystackDeps,
  access: Access,
  raw: ConnectPaystackInput,
) {
  requireFinanceSetup(access)
  const input = connectPaystackSchema.parse(raw)
  if (!paystackOn()) {
    throw new ORPCError('CONFLICT', { message: 'Paystack payments are switched off for now.' })
  }
  if (input.demo && !deps.payments.demoAllowed) {
    throw new ORPCError('BAD_REQUEST', { message: 'Demo Paystack is for local servers only.' })
  }
  if (!input.demo && !input.secretKey) throw keyRejected()
  const checked = input.demo ? { businessName: null } : await checkKey(deps, input.secretKey ?? '')
  const done = await deps.db.transaction(async (tx) => {
    const company = await holdCompany(tx, access, input.propertyId)
    const { hotel } = company
    if (await activeConnection(tx, access.organizationId, hotel.entityId)) {
      throw alreadyConnected(hotel.entityName)
    }
    const mode = input.demo ? 'test' : modeOfKey(input.secretKey ?? '')
    // Demo Paystack is a local stand-in, so it is allowed on the demo's live hotels.
    const firstLive = company.live[0]
    if (mode === 'test' && !input.demo && firstLive) throw testKeyOnLive(firstLive.name)
    const account = await paysInto(tx, access, hotel, input.paysIntoBankAccountId)
    const webhook = newWebhookToken()
    const key = input.demo ? `demo_${webhook.token}` : (input.secretKey ?? '')
    const [row] = await tx
      .insert(paymentProviderConnections)
      .values({
        organizationId: access.organizationId,
        entityId: hotel.entityId,
        provider: input.demo ? 'demo' : 'paystack',
        mode,
        secretKeySealed: sealSecret(key),
        keyLast4: key.slice(-4),
        businessName: checked.businessName ?? hotel.entityName,
        webhookTokenHash: webhook.hash,
        webhookTokenSealed: sealSecret(webhook.token),
        paysIntoBankAccountId: account.id,
        feePayer: input.feePayer,
        connectedByMemberId: access.memberId,
        connectedByName: access.userName,
      })
      .returning()
    if (!row) throw new Error('connection not written')
    await tx.insert(paymentProviderFeeRates).values({
      organizationId: access.organizationId,
      connectionId: row.id,
      percent: PAYSTACK_DEFAULT_RATE.percent,
      flat: PAYSTACK_DEFAULT_RATE.flat,
      flatWaivedBelow: PAYSTACK_DEFAULT_RATE.flatWaivedBelow,
      cap: PAYSTACK_DEFAULT_RATE.cap,
      // In force from the company's earliest business date: it covers every request.
      effectiveFrom: company.earliest,
      source: `${PAYSTACK_DEFAULT_RATE.source}, checked ${PAYSTACK_DEFAULT_RATE.checkedOn}`,
      checkedOn: PAYSTACK_DEFAULT_RATE.checkedOn,
      byName: access.userName,
    })
    await audit(tx, access, company, 'connected', {
      after: {
        ...describeRow(row),
        paysInto: bankAccountLabel(account),
        feePayer: row.feePayer,
      },
    })
    const notice: Notice = {
      company: hotel.entityName,
      businessName: row.businessName,
      what: 'changed',
    }
    return { company, notice }
  })
  return finish(deps, access, input.propertyId, done)
}

export async function changeKey(
  deps: PaystackDeps,
  access: Access,
  input: { propertyId: string; secretKey: string },
) {
  requireFinanceSetup(access)
  const checked = await checkKey(deps, input.secretKey)
  const done = await deps.db.transaction(async (tx) => {
    const company = await holdCompany(tx, access, input.propertyId)
    const row = await lockConnection(tx, access, company.hotel)
    // As disconnect: a waiting payment was asked with the old key; it's verified with it too.
    const waiting = await waitingOn(tx, row.id)
    if (waiting) throw disconnectWaiting(waiting.count, waiting.until, company.hotel.timeZone)
    const mode = modeOfKey(input.secretKey)
    const firstLive = company.live[0]
    if (mode === 'test' && firstLive) throw testKeyOnLive(firstLive.name)
    const [after] = await tx
      .update(paymentProviderConnections)
      .set({
        provider: 'paystack',
        mode,
        secretKeySealed: sealSecret(input.secretKey),
        previousKeySealed: row.provider === 'paystack' ? row.secretKeySealed : null,
        previousKeyUntil: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        keyLast4: input.secretKey.slice(-4),
        businessName: checked.businessName ?? row.businessName,
      })
      .where(eq(paymentProviderConnections.id, row.id))
      .returning()
    if (!after) throw new Error('connection not updated')
    await audit(tx, access, company, 'key_changed', {
      before: describeRow(row),
      after: describeRow(after),
    })
    const notice: Notice = {
      company: company.hotel.entityName,
      businessName: after.businessName,
      what: 'changed',
    }
    return { company, notice }
  })
  return finish(deps, access, input.propertyId, done)
}

export async function updateConnection(
  deps: PaystackDeps,
  access: Access,
  input: { propertyId: string; paysIntoBankAccountId: string; feePayer: FeePayer },
) {
  requireFinanceSetup(access)
  const done = await deps.db.transaction(async (tx) => {
    const company = await holdCompany(tx, access, input.propertyId)
    const row = await lockConnection(tx, access, company.hotel)
    const account = await paysInto(tx, access, company.hotel, input.paysIntoBankAccountId)
    if (account.id === row.paysIntoBankAccountId && input.feePayer === row.feePayer) {
      return { company, notice: null }
    }
    const [previous] = await tx
      .select()
      .from(bankAccounts)
      .where(eq(bankAccounts.id, row.paysIntoBankAccountId))
    await tx
      .update(paymentProviderConnections)
      .set({ paysIntoBankAccountId: account.id, feePayer: input.feePayer })
      .where(eq(paymentProviderConnections.id, row.id))
    await audit(tx, access, company, 'settings_changed', {
      before: {
        paysInto: previous ? bankAccountLabel(previous) : null,
        feePayer: row.feePayer,
      },
      after: {
        connectionId: row.id,
        paysInto: bankAccountLabel(account),
        feePayer: input.feePayer,
      },
    })
    return { company, notice: null }
  })
  return finish(deps, access, input.propertyId, done)
}

export async function rotateWebhook(
  deps: PaystackDeps,
  access: Access,
  input: { propertyId: string },
) {
  requireFinanceSetup(access)
  const done = await deps.db.transaction(async (tx) => {
    const company = await holdCompany(tx, access, input.propertyId)
    const row = await lockConnection(tx, access, company.hotel)
    const webhook = newWebhookToken()
    await tx
      .update(paymentProviderConnections)
      .set({ webhookTokenHash: webhook.hash, webhookTokenSealed: sealSecret(webhook.token) })
      .where(eq(paymentProviderConnections.id, row.id))
    await audit(tx, access, company, 'webhook_rotated', { after: describeRow(row) })
    return { company, notice: null }
  })
  return finish(deps, access, input.propertyId, done)
}

export async function addFeeRate(deps: PaystackDeps, access: Access, raw: AddFeeRateInput) {
  requireFinanceSetup(access)
  const input = addFeeRateSchema.parse(raw)
  const done = await deps.db.transaction(async (tx) => {
    const company = await holdCompany(tx, access, input.propertyId)
    const row = await lockConnection(tx, access, company.hotel)
    const rule = await companyRule(tx, access, company.hotel.entityId)
    const latest =
      rule.hotels
        .map((h) => h.businessDate)
        .sort()
        .at(-1) ?? ''
    if (input.effectiveFrom <= latest) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'Start a new rate after every hotel’s current business date.',
        data: { code: 'START_TOO_EARLY', field: 'effectiveFrom' },
      })
    }
    try {
      await tx.insert(paymentProviderFeeRates).values({
        organizationId: access.organizationId,
        connectionId: row.id,
        percent: input.percent,
        flat: input.flat,
        flatWaivedBelow: input.flatWaivedBelow,
        cap: input.cap,
        effectiveFrom: input.effectiveFrom,
        source: input.source,
        checkedOn: company.hotel.businessDate,
        byName: access.userName,
      })
    } catch {
      throw new ORPCError('CONFLICT', {
        message: 'A rate already starts on that date.',
        data: { code: 'START_TOO_EARLY', field: 'effectiveFrom' },
      })
    }
    await audit(tx, access, company, 'fee_rate_added', {
      after: {
        connectionId: row.id,
        percent: input.percent,
        flat: input.flat,
        flatWaivedBelow: input.flatWaivedBelow,
        cap: input.cap,
        effectiveFrom: input.effectiveFrom,
        source: input.source,
      },
    })
    return { company, notice: null }
  })
  return finish(deps, access, input.propertyId, done)
}

export async function disconnectPaystack(
  deps: PaystackDeps,
  access: Access,
  input: { propertyId: string; reason: string },
) {
  requireFinanceSetup(access)
  const done = await deps.db.transaction(async (tx) => {
    const company = await holdCompany(tx, access, input.propertyId)
    const row = await lockConnection(tx, access, company.hotel)
    const waiting = await waitingOn(tx, row.id)
    if (waiting) throw disconnectWaiting(waiting.count, waiting.until, company.hotel.timeZone)
    await tx
      .update(paymentProviderConnections)
      .set({
        status: 'disconnected',
        disconnectedAt: new Date(),
        disconnectReason: input.reason.trim(),
      })
      .where(eq(paymentProviderConnections.id, row.id))
    await audit(tx, access, company, 'disconnected', {
      after: describeRow(row),
      reason: input.reason.trim(),
    })
    const notice: Notice = {
      company: company.hotel.entityName,
      businessName: row.businessName,
      what: 'disconnected',
    }
    return { company, notice }
  })
  return finish(deps, access, input.propertyId, done)
}
