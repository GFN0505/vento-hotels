// The `owner_report.send` job (spec: "Behind the scenes"): queued when night audit closes a day,
// it emails that hotel's report to each owner, group admin and GM who can read it, once. Under a
// lock on the day close it checks `owner_report.sent`, sends, and records it, so a retry or a
// second job sends nothing more. WhatsApp waits behind its provider (providers/whatsapp.ts) until one
// is chosen and members have numbers; its one-line summary opens the email meanwhile.
import {
  compactNaira,
  firstName,
  formatMoney,
  formatRateDate,
  type OwnerReport,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { members, users } from '../db/schema/auth.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { companyBrand, type EmailBrand, hotelBrand, rendered } from '../email/brand.ts'
import {
  bigNumbers,
  card,
  heading,
  itemList,
  para,
  renderLayout,
  subheading,
} from '../email/html.ts'
import { logger } from '../observability/log.ts'
import type { EmailMessage, EmailProvider } from '../providers/email.ts'
import { readBookingHotel } from '../reservations/context.ts'
import { type Access, can, loadAccess } from '../tenancy/access.ts'
import { fromHotel, hotelSender } from '../tenancy/email-sender.ts'
import { buildOwnerReport, companySection } from './read.ts'

export type OwnerReportDeps = {
  db: Database
  email: EmailProvider
  webOrigin: string
  allFeatures?: boolean | undefined
}

const RECIPIENT_ROLES = ['owner', 'group_admin', 'general_manager']

// Who gets this hotel's report: owners, group admins and GMs who hold `leakage.view` (overrides
// respected) for this hotel, with the front desk module on.
export async function recipientsOf(
  db: Pick<Database, 'select'>,
  organizationId: string,
  propertyId: string,
  allFeatures = false,
): Promise<{ email: string; access: Access }[]> {
  const people = await db
    .select({ userId: users.id, name: users.name, email: users.email })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.organizationId, organizationId), inArray(members.role, RECIPIENT_ROLES)))
  const out: { email: string; access: Access }[] = []
  for (const person of people) {
    const access = await loadAccess(
      db,
      organizationId,
      { id: person.userId, name: person.name },
      { allFeatures },
    )
    if (!access) continue
    if (!access.features.includes('front_desk') || !can(access, 'leakage.view')) continue
    if (!access.allProperties && !access.propertyIds.includes(propertyId)) continue
    out.push({ email: person.email, access })
  }
  return out
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export function subjectOf(report: OwnerReport): string {
  const date = report.date ? formatRateDate(report.date) : ''
  const f = report.figures
  if (!f) return `${report.hotel.name} · ${date}`
  const exceptions =
    report.exceptions === 0 ? 'no exceptions' : plural(report.exceptions, 'exception')
  return `${report.hotel.name} · ${date}: ${Math.round(Number(f.occupancyPercent))}% occupied, ${compactNaira(f.revenueNet)} revenue, ${exceptions}`
}

// The one-line summary (ux-writing: the WhatsApp format): "Kora Victoria Island · 25 Nov 2026:
// Occupancy 71% (85 of 119) · ADR ₦159k · Revenue ₦18.6M · Collected ₦8.9M. Exceptions (3): 1
// discount (Chiamaka Eze, approved by Tunde Bello) · 2 voids (Tunde Bello)".
export function summaryOf(report: OwnerReport): string {
  const f = report.figures
  const date = report.date ? formatRateDate(report.date) : ''
  if (!f) return `${report.hotel.name} · ${date}`
  const numbers = `Occupancy ${Math.round(Number(f.occupancyPercent))}% (${f.occupied} of ${f.available}) · Average room price ${compactNaira(f.adr)} · Revenue ${compactNaira(f.revenueNet)} · Collected ${compactNaira(f.collectedTotal)}`
  if (report.exceptions === 0)
    return `${report.hotel.name} · ${date}: ${numbers}. No exceptions for ${date}.`
  const groups = report.groups.map((g) => {
    // "1 quick turn (Room 304, Chiamaka)": the rooms and who checked in or cleaned.
    if (g.type === 'quick_turn')
      return `${g.items.length} ${g.label.toLowerCase()} (${quickTurnWho(g)})`
    const names = [...new Set(g.items.map((i) => i.by).filter((n): n is string => Boolean(n)))]
    const approvers = [
      ...new Set(g.items.map((i) => i.approvedBy).filter((n): n is string => Boolean(n))),
    ]
    const who = [names.join(', '), approvers.length ? `approved by ${approvers.join(', ')}` : '']
      .filter(Boolean)
      .join(', ')
    return `${g.items.length} ${g.label.toLowerCase()}${who ? ` (${who})` : ''}`
  })
  return `${report.hotel.name} · ${date}: ${numbers}. Exceptions (${report.exceptions}): ${groups.join(' · ')}`
}

function quickTurnWho(group: OwnerReport['groups'][number]): string {
  const rooms = group.items.map((i) => i.title.match(/^Room (\S+)/)?.[1]).filter(Boolean)
  const names = [...new Set(group.items.map((i) => i.by && firstName(i.by)).filter(Boolean))]
  return [...rooms.map((r) => `Room ${r}`), ...names].join(', ')
}

// The email body: the numbers, then every exception by type with names and amounts, then the link.
// Plain text: readable on any phone, and nothing in it an email client can hide.
export function textOf(report: OwnerReport, link: string | null): string {
  const f = report.figures
  const date = report.date ? formatRateDate(report.date) : ''
  const open = link ? `Open the full report: ${link}` : 'Open Leakage in Vento for the full report.'
  if (!f || !report.close) return `${report.hotel.name} · ${date}\n\n${open}`
  // The one-line summary is WhatsApp's; the email's subject already says it, so it starts here.
  const lines = [
    `${report.hotel.name} · Business date ${date}`,
    '',
    `Occupancy ${f.occupancyPercent}% (${f.occupied} of ${f.available} rooms)`,
    `Average room price ${naira(f.adr)} · Room revenue per room ${naira(f.revpar)}`,
    `Revenue ${naira(f.revenueNet)} before taxes`,
    `Collected ${naira(f.collectedTotal)}${f.collected.length ? ` (${f.collected.map((c) => `${c.label} ${naira(c.amount)}`).join(', ')})` : ''}`,
  ]
  if (f.chargedToCompanies !== '0.00') {
    lines.push(`Charged to company accounts ${naira(f.chargedToCompanies)}`)
  }
  lines.push('')
  if (report.exceptions === 0) {
    lines.push(`No exceptions for ${date}.`)
  } else {
    lines.push(`Exceptions (${report.exceptions})`)
    for (const group of report.groups) {
      const info = group.type === 'quick_turn' ? ' · revenue, not a reduction' : ''
      lines.push('', `${group.label} (${group.items.length})${info}`)
      for (const item of group.items) {
        const amount = item.amount
          ? `${formatMoney({ amount: item.amount, currency: item.currency })}${item.sign ? ` ${item.sign}` : ''}`
          : null
        const parts = [
          item.title,
          amount,
          item.by,
          item.reason ? `Reason: ${item.reason}` : null,
          item.approvedBy ? `approved by ${item.approvedBy}` : null,
        ].filter(Boolean)
        lines.push(`- ${parts.join(' · ')}`)
      }
    }
  }
  // Stage 5 brick 1: the company's own exceptions, for a reader who sees the whole company.
  const company = report.company
  if (company && company.groups.length > 0) {
    lines.push('', `${company.name} · company ledger`)
    for (const group of company.groups) {
      lines.push('', `${group.label} (${group.items.length})`)
      for (const item of group.items) {
        const parts = [
          item.title,
          item.amount ? formatMoney({ amount: item.amount, currency: item.currency }) : null,
          item.by,
          item.reason ? `Reason: ${item.reason}` : null,
          item.approvedBy ? `approved by ${item.approvedBy}` : null,
        ].filter(Boolean)
        lines.push(`- ${parts.join(' · ')}`)
      }
    }
  }
  const closedAt = new Intl.DateTimeFormat('en-GB', {
    timeZone: report.hotel.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(report.close.closedAt))
  lines.push(
    '',
    open,
    '',
    `Sent by Vento after night audit closed ${date} at ${closedAt} (${report.close.closedByName}).`,
  )
  return lines.join('\n')
}

const itemAmount = (item: OwnerReport['groups'][number]['items'][number]) =>
  item.amount
    ? `${formatMoney({ amount: item.amount, currency: item.currency })}${'sign' in item && item.sign ? ` ${item.sign}` : ''}`
    : ''

const itemWho = (item: OwnerReport['groups'][number]['items'][number]) =>
  [item.by, item.approvedBy ? `approved by ${item.approvedBy}` : null].filter(Boolean).join(', ')

function exceptionTables(groups: OwnerReport['groups'], quickTurnNote: boolean): string[] {
  return groups.flatMap((group) => [
    subheading(
      `${group.label} (${group.items.length})${quickTurnNote && group.type === 'quick_turn' ? ' · revenue, not a reduction' : ''}`,
    ),
    itemList(
      group.items.map((item) => ({
        title: item.title,
        detail: [itemWho(item), item.reason ? `Reason: ${item.reason}` : null]
          .filter(Boolean)
          .join(' · '),
        amount: itemAmount(item),
      })),
    ),
  ])
}

// The branded email: the same facts as textOf, the numbers big, the exceptions in a compact table.
export function htmlOf(report: OwnerReport, link: string | null, brand: EmailBrand): string {
  const f = report.figures
  const date = report.date ? formatRateDate(report.date) : ''
  const subject = subjectOf(report)
  const open = link ? null : para('Open Leakage in Vento for the full report.')
  const button = link ? { label: 'Open the full report', url: link } : null
  if (!f || !report.close) {
    return renderLayout({
      brand,
      subject,
      preheader: subject,
      body: [heading(`Daily report · ${date}`), ...(open ? [open] : [])],
      button,
    })
  }
  const body = [
    heading('Daily report'),
    para(`${report.hotel.name} · Business date ${date}`, { muted: true, size: 14 }),
    // Big and short (₦18.6M) so two fit side by side on a phone; the exact amount underneath.
    bigNumbers([
      {
        label: 'Occupancy',
        value: `${f.occupancyPercent}%`,
        sub: `${f.occupied} of ${f.available} rooms`,
      },
      {
        label: 'Average room price',
        value: compactNaira(f.adr),
        sub: `${naira(f.adr)} · Room revenue per room ${naira(f.revpar)}`,
      },
      {
        label: 'Revenue',
        value: compactNaira(f.revenueNet),
        sub: `${naira(f.revenueNet)} before taxes`,
      },
      {
        label: 'Collected',
        value: compactNaira(f.collectedTotal),
        sub: [
          naira(f.collectedTotal),
          ...f.collected.map((c) => `${c.label} ${naira(c.amount)}`),
        ].join(' · '),
      },
    ]),
  ]
  if (f.chargedToCompanies !== '0.00') {
    body.push(
      card({
        rows: [
          {
            label: 'Charged to company accounts',
            value: naira(f.chargedToCompanies),
            strong: true,
          },
        ],
      }),
    )
  }
  if (report.exceptions === 0) {
    body.push(
      card({
        status: { text: 'All clear', tone: 'good' },
        rows: [{ label: 'Exceptions', value: `No exceptions for ${date}.` }],
      }),
    )
  } else {
    body.push(subheading(`Exceptions (${report.exceptions})`))
    body.push(...exceptionTables(report.groups, true))
  }
  const company = report.company
  if (company && company.groups.length > 0) {
    body.push(subheading(`${company.name} · company ledger`))
    body.push(...exceptionTables(company.groups, false))
  }
  if (open) body.push(open)
  const closedAt = new Intl.DateTimeFormat('en-GB', {
    timeZone: report.hotel.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(report.close.closedAt))
  return renderLayout({
    brand,
    subject,
    preheader: summaryOf(report),
    body,
    button,
    after: [
      para(
        `Sent by Vento after night audit closed ${date} at ${closedAt} (${report.close.closedByName}).`,
        {
          muted: true,
          size: 12,
        },
      ),
    ],
  })
}

export const reportLink = (webOrigin: string, propertyId: string, date: string) =>
  `${webOrigin}/leakage?hotel=${propertyId}&date=${date}`

// Records `owner_report.sent` and builds the message under the day close's lock, then sends after
// the commit: a retry, a second job or the sweep finds it recorded and sends nothing more (at most
// once per recipient; each email is then retried by its own email.send job).
export async function sendOwnerReport(
  deps: OwnerReportDeps,
  dayCloseId: string,
): Promise<{ sent: number } | null> {
  const prepared = await deps.db.transaction(async (tx) => {
    const [close] = await tx
      .select({
        id: dayCloses.id,
        organizationId: dayCloses.organizationId,
        propertyId: dayCloses.propertyId,
        businessDate: dayCloses.businessDate,
      })
      .from(dayCloses)
      .where(eq(dayCloses.id, dayCloseId))
      .for('update')
    if (!close) return null
    const [already] = await tx
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, close.organizationId),
          eq(auditEvents.entityType, 'day_close'),
          eq(auditEvents.entityId, close.id),
          eq(auditEvents.action, 'owner_report.sent'),
        ),
      )
    if (already) return null
    const recipients = await recipientsOf(
      tx,
      close.organizationId,
      close.propertyId,
      deps.allFeatures,
    )
    // Every recipient passed the same check (leakage.view at this hotel), so one report built with
    // the first one's access is what each of them could read. Build per person if that changes.
    // The company section (stage 5 brick 1) is per reader: built for each recipient.
    const first = recipients[0]
    const messages: EmailMessage[] = []
    let exceptions = 0
    if (first) {
      const hotel = await readBookingHotel(tx, first.access, close.propertyId)
      const report = await buildOwnerReport(tx, first.access, hotel, close.businessDate)
      exceptions = report.exceptions
      // One hotel's report: from its name and own address (decision 0049), in its look.
      const sender = await hotelSender(tx, close.organizationId, close.propertyId)
      const from = sender ? fromHotel(sender) : {}
      const brand =
        (await hotelBrand(tx, close.organizationId, close.propertyId)) ??
        companyBrand(report.hotel.name)
      const link = deps.webOrigin
        ? reportLink(deps.webOrigin, close.propertyId, close.businessDate)
        : null
      for (const recipient of recipients) {
        const own = {
          ...report,
          company: await companySection(tx, recipient.access, hotel, close.businessDate),
        }
        messages.push({
          to: recipient.email,
          ...rendered(brand, {
            subject: subjectOf(own),
            text: textOf(own, link),
            html: htmlOf(own, link, brand),
          }),
          ...from,
        })
      }
    } else {
      logger.warn(
        { organizationId: close.organizationId, propertyId: close.propertyId },
        "Owner's daily report has no recipients",
      )
    }
    await recordSystemAudit(
      tx,
      close.organizationId,
      {
        action: 'owner_report.sent',
        entityType: 'day_close',
        entityId: close.id,
        propertyId: close.propertyId,
        businessDate: close.businessDate,
        // Counts only: who received it is the member list, not guest data.
        after: { recipients: recipients.length, channels: ['email'], exceptions },
      },
      'Vento',
    )
    return { close, messages, to: recipients.map((r) => r.email) }
  })
  if (!prepared) return null
  const { close, messages, to } = prepared
  for (const message of messages) await deps.email.send(message)
  logger.info(
    { organizationId: close.organizationId, propertyId: close.propertyId, sent: to.length },
    "Owner's daily report sent",
  )
  return { sent: to.length }
}

// Day closes of the last two days whose report was never recorded (the job couldn't be queued
// after the close, or it failed every retry). The sweep queues them again.
export async function unsentCloses(db: Pick<Database, 'execute'>): Promise<string[]> {
  const result = await db.execute<{ id: string }>(sql`
    select dc.id from day_closes dc
    where dc.closed_at > now() - interval '2 days'
      and dc.closed_at < now() - interval '10 minutes'
      and not exists (
        select 1 from audit_events e
        where e.organization_id = dc.organization_id and e.entity_type = 'day_close'
          and e.entity_id = dc.id and e.action = 'owner_report.sent'
      )
    order by dc.closed_at
    limit 100
  `)
  return result.rows.map((r) => r.id)
}
