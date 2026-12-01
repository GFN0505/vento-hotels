// The `owner_report.send` job (spec: "Behind the scenes"): queued when night audit closes a day,
// it emails that hotel's report to each owner, group admin and GM who can read it, once. Under a
// lock on the day close it checks `owner_report.sent`, sends, and records it, so a retry or a
// second job sends nothing more. WhatsApp waits behind its provider (providers/whatsapp.ts) until one
// is chosen and members have numbers; its one-line summary opens the email meanwhile.
import { compactNaira, formatMoney, formatRateDate, type OwnerReport } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { members, users } from '../db/schema/auth.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { logger } from '../observability/log.ts'
import type { EmailProvider } from '../providers/email.ts'
import { readBookingHotel } from '../reservations/context.ts'
import { type Access, can, loadAccess } from '../tenancy/access.ts'
import { buildOwnerReport } from './read.ts'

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
  const numbers = `Occupancy ${Math.round(Number(f.occupancyPercent))}% (${f.occupied} of ${f.available}) · ADR ${compactNaira(f.adr)} · Revenue ${compactNaira(f.revenueNet)} · Collected ${compactNaira(f.collectedTotal)}`
  if (report.exceptions === 0)
    return `${report.hotel.name} · ${date}: ${numbers}. No exceptions for ${date}.`
  const groups = report.groups.map((g) => {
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

// The email body: the numbers, then every exception by type with names and amounts, then the link.
// Plain text: readable on any phone, and nothing in it an email client can hide.
export function textOf(report: OwnerReport, link: string): string {
  const f = report.figures
  const date = report.date ? formatRateDate(report.date) : ''
  if (!f || !report.close) return `${report.hotel.name} · ${date}\n\nOpen the report: ${link}`
  const lines = [
    summaryOf(report),
    '',
    `${report.hotel.name} · Business date ${date}`,
    '',
    `Occupancy ${f.occupancyPercent}% (${f.occupied} of ${f.available} rooms)`,
    `ADR ${naira(f.adr)} · RevPAR ${naira(f.revpar)}`,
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
      lines.push('', `${group.label} (${group.items.length})`)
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
  const closedAt = new Intl.DateTimeFormat('en-GB', {
    timeZone: report.hotel.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(report.close.closedAt))
  lines.push(
    '',
    `Open the full report: ${link}`,
    '',
    `Sent by Vento after night audit closed ${date} at ${closedAt} (${report.close.closedByName}).`,
  )
  return lines.join('\n')
}

export const reportLink = (webOrigin: string, propertyId: string, date: string) =>
  `${webOrigin}/leakage?hotel=${propertyId}&date=${date}`

export async function sendOwnerReport(
  deps: OwnerReportDeps,
  dayCloseId: string,
): Promise<{ sent: number } | null> {
  return deps.db.transaction(async (tx) => {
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
    const first = recipients[0]
    let exceptions = 0
    if (first) {
      const hotel = await readBookingHotel(tx, first.access, close.propertyId)
      const report = await buildOwnerReport(tx, first.access, hotel, close.businessDate)
      exceptions = report.exceptions
      const message = {
        subject: subjectOf(report),
        text: textOf(report, reportLink(deps.webOrigin, close.propertyId, close.businessDate)),
      }
      for (const person of recipients) {
        await deps.email.send({ to: person.email, ...message })
      }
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
    logger.info(
      {
        organizationId: close.organizationId,
        propertyId: close.propertyId,
        sent: recipients.length,
      },
      "Owner's daily report sent",
    )
    return { sent: recipients.length }
  })
}
