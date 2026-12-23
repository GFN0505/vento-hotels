// What the POS screens show, kept apart so it's tested without a browser (spec:
// docs/specs/stage-3-take-orders.md). The table map is the server's copy with this tablet's queued
// commands applied on top, in the order they were taken, so a check opened offline, its lines,
// covers, a Send or a removed line show at once. Lines are priced from the saved menu as a preview;
// the server prices them again when they sync.
import {
  COMP_LABELS,
  type CompReason,
  checkTaxes,
  checkTotal,
  linePrice,
  type MenuTaxCategory,
  type ModifierGroup,
  mergedCovers,
  owedOf,
  type PosCheck,
  type PosCheckLine,
  type PosFloor,
  type PosMenu,
  reasonWords,
  splitCovers,
} from '@vento/shared'
import type { PosCommand, Queued } from '@/offline/outbox-rules'

// An item as the tablet keeps it (the device menu).
export type SoldItem = PosMenu['items'][number]
export type MenuOutlet = PosMenu['outlets'][number]

const isPos = (item: Queued): item is Queued & PosCommand => item.kind.startsWith('pos.check.')

export type ShownFloor = PosFloor & {
  // Lines and checks still on this device, for "saved on this device".
  savedHere: Set<string>
}

// What a check that was never billed or paid carries.
export const noBill = (): Pick<
  PosCheck,
  'status' | 'billedAt' | 'billCopies' | 'taxes' | 'payments'
> => ({ status: 'open', billedAt: null, billCopies: 0, taxes: null, payments: [] })

// A change to a billed check takes the bill back, as the server does.
function withLines(check: PosCheck, lines: PosCheckLine[]): PosCheck {
  const reopened =
    check.status === 'billed' ? { status: 'open' as const, taxes: null, billCopies: 0 } : {}
  return { ...check, ...reopened, lines, total: checkTotal(lines) }
}

// The server's map with the tablet's waiting commands for this outlet on top.
export function shownFloor(floor: PosFloor, queue: readonly Queued[]): ShownFloor {
  const savedHere = new Set<string>()
  let checks = [...floor.checks]
  const change = (id: string, next: (check: PosCheck) => PosCheck) => {
    checks = checks.map((check) => (check.id === id ? next(check) : check))
  }
  for (const item of queue) {
    if (!isPos(item) || item.state !== 'waiting' || item.outletId !== floor.outlet.id) continue
    switch (item.kind) {
      case 'pos.check.open': {
        savedHere.add(item.input.id)
        if (checks.some((check) => check.id === item.input.id)) break
        checks = [
          {
            id: item.input.id,
            number: 0,
            outletId: item.input.outletId,
            tableId: item.input.tableId ?? null,
            room:
              item.input.room && item.room
                ? {
                    roomId: item.input.room.roomId,
                    stayId: item.input.room.stayId,
                    number: item.room.number,
                    guestName: item.room.guestName,
                  }
                : null,
            covers: item.input.covers,
            serverMemberId: item.memberId,
            serverName: item.serverName,
            openedAt: item.input.occurredAt,
            businessDate: '',
            total: '0.00',
            lines: [],
            ...noBill(),
          },
          ...checks,
        ]
        break
      }
      case 'pos.check.addLines':
        for (const line of item.preview) savedHere.add(line.id)
        change(item.input.checkId, (check) =>
          withLines(check, [
            ...check.lines,
            ...item.preview.filter((line) => !check.lines.some((had) => had.id === line.id)),
          ]),
        )
        break
      case 'pos.check.setCovers':
        change(item.input.checkId, (check) => ({ ...check, covers: item.input.covers }))
        break
      case 'pos.check.send':
        change(item.input.checkId, (check) =>
          withLines(
            check,
            check.lines.map((line) => {
              if (line.status !== 'new') return line
              savedHere.add(line.id)
              return { ...line, status: 'sent', sentAt: item.input.occurredAt }
            }),
          ),
        )
        break
      case 'pos.check.voidSent':
        change(item.input.checkId, (check) =>
          withLines(
            check,
            check.lines.filter((line) => line.id !== item.input.lineId),
          ),
        )
        break
      case 'pos.check.comp':
        change(item.input.checkId, (check) =>
          withLines(
            check,
            check.lines.map((line) =>
              line.id !== item.input.lineId || line.comp
                ? line
                : {
                    ...line,
                    lineTotal: '0.00',
                    comp: {
                      value: line.lineTotal,
                      reason: compWords(item.input.reason, item.input.note),
                      byName: item.compedBy,
                    },
                  },
            ),
          ),
        )
        break
      case 'pos.check.voidUnsent':
        change(item.input.checkId, (check) =>
          withLines(
            check,
            check.lines.filter((line) => line.id !== item.input.lineId || line.status !== 'new'),
          ),
        )
        break
      // Brick 5: the bill is printed (a reprint counts), checks split and merge, payments on the shift.
      case 'pos.check.bill':
        change(item.input.checkId, (check) => ({
          ...check,
          status: check.status === 'open' ? 'billed' : check.status,
          billCopies: check.billCopies + 1,
        }))
        break
      case 'pos.check.split': {
        const source = checks.find((check) => check.id === item.input.checkId)
        if (!source) break
        const parts = item.input.parts
        const moved = new Set(parts.flatMap((part) => part.lineIds))
        // Covers move with their seats, as the server does (D56).
        const covers = splitCovers(source, parts)
        for (const part of parts) savedHere.add(part.id)
        const made = parts.map(
          (part, index): PosCheck =>
            withLines(
              {
                ...source,
                id: part.id,
                number: 0,
                covers: covers.parts[index] ?? 0,
                openedAt: item.input.occurredAt,
                ...noBill(),
              },
              source.lines.filter((line) => part.lineIds.includes(line.id)),
            ),
        )
        change(source.id, (check) =>
          withLines(
            { ...check, status: 'open', taxes: null, covers: covers.stays },
            check.lines.filter((line) => !moved.has(line.id)),
          ),
        )
        checks = [...made, ...checks]
        break
      }
      case 'pos.check.merge': {
        const from = checks.find((check) => check.id === item.input.fromCheckId)
        if (!from) break
        checks = checks.filter((check) => check.id !== from.id)
        change(item.input.checkId, (check) =>
          withLines(
            {
              ...check,
              status: 'open',
              taxes: null,
              covers: mergedCovers(check.covers, from.covers),
            },
            [...check.lines, ...from.lines],
          ),
        )
        break
      }
      case 'pos.check.postToRoom':
        // Charged to the room: the check leaves the table map at once.
        checks = checks.filter((check) => check.id !== item.input.checkId)
        break
      case 'pos.check.pay': {
        const taken = item.input.lines
        change(item.input.checkId, (check) => {
          const had = check.payments.map((payment) => payment.id)
          const added = taken
            .filter((line) => !had.includes(line.id))
            .map((line) => ({
              id: line.id,
              method: line.method,
              amount: line.amount,
              reference: line.reference ?? null,
              terminal: null,
              notConfirmed: line.method === 'bank_transfer',
              byName: item.byName,
              at: item.input.occurredAt,
            }))
          const next = { ...check, payments: [...check.payments, ...added] }
          return owedOf(next) === '0.00' ? { ...next, status: 'paid' } : next
        })
        checks = checks.filter((check) => check.status !== 'paid')
        break
      }
    }
  }
  checks.sort((a, b) => b.openedAt.localeCompare(a.openedAt) || b.id.localeCompare(a.id))
  return { ...floor, checks, savedHere }
}

const compWords = (reason: CompReason, note?: string) => reasonWords(COMP_LABELS[reason], note)

// An item's price at an outlet, or undefined when it isn't sold there.
export const priceAt = (item: Pick<SoldItem, 'prices'>, outletId: string) =>
  item.prices.find((price) => price.outletId === outletId)?.price

// The items an outlet sells, in menu order, by category.
export function soldAt(items: readonly SoldItem[], outletId: string): SoldItem[] {
  return items.filter((item) => priceAt(item, outletId) !== undefined)
}

export type Choices = Record<string, string[]>

// What's missing before Add: a required group with no choice.
export function missingChoice(groups: readonly ModifierGroup[], choices: Choices) {
  return groups.find((group) => group.rule === 'one_required' && !choices[group.id]?.length)
}

// A tap on a choice: pick-one groups swap, pick-any groups toggle; tapping a chosen optional one
// clears it.
export function toggleChoice(group: ModifierGroup, choices: Choices, optionId: string): Choices {
  const had = choices[group.id] ?? []
  if (group.rule === 'any') {
    const next = had.includes(optionId) ? had.filter((id) => id !== optionId) : [...had, optionId]
    return { ...choices, [group.id]: next }
  }
  if (had.includes(optionId)) {
    return group.rule === 'one_optional' ? { ...choices, [group.id]: [] } : choices
  }
  return { ...choices, [group.id]: [optionId] }
}

// The line the tablet shows until the server answers: the item at the outlet with its options.
export function previewLine(args: {
  id: string
  item: SoldItem
  outletId: string
  seat: number | null
  quantity: number
  choices: Choices
  note: string | null
  addedByName: string
}): PosCheckLine | undefined {
  const price = priceAt(args.item, args.outletId)
  if (!price) return undefined
  const chosen = args.item.groups.flatMap((group) =>
    group.options.filter((option) => args.choices[group.id]?.includes(option.id)),
  )
  return {
    id: args.id,
    seat: args.seat,
    itemId: args.item.id,
    name: args.item.name,
    stationId: args.item.stationId,
    quantity: args.quantity,
    note: args.note,
    status: 'new',
    sentAt: null,
    addedByName: args.addedByName,
    comp: null,
    modifiers: chosen.map((option) => ({
      optionId: option.id,
      name: option.name,
      price: option.price,
    })),
    ...linePrice(
      price,
      chosen.map((option) => option.price),
      args.quantity,
    ),
  }
}

// "New · not sent" first, then each Send's lines under its time, latest first.
export function lineGroups(lines: readonly PosCheckLine[]) {
  const unsent = lines.filter((line) => line.status === 'new')
  const sent = new Map<string, PosCheckLine[]>()
  for (const line of lines) {
    if (line.status !== 'sent' || !line.sentAt) continue
    const minute = line.sentAt.slice(0, 16)
    sent.set(minute, [...(sent.get(minute) ?? []), line])
  }
  return {
    unsent,
    sent: [...sent.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([, group]) => ({ at: group[0]?.sentAt ?? '', lines: group })),
  }
}

// What the bill says the total includes (D10): the server's breakdown once the bill printed, or
// else the same calculation from the saved menu's tax categories and the rules in force it came
// with, so the dialog and an offline print list service charge, VAT and consumption tax too. Null
// when the hotel's taxes aren't known (not set up, or an outlet whose prices exclude taxes).
export function billTaxes(
  check: Pick<PosCheck, 'taxes' | 'lines'>,
  menu: Pick<PosMenu, 'items' | 'taxRules'>,
  pricesIncludeTaxes: boolean,
): PosCheck['taxes'] {
  if (check.taxes) return check.taxes
  if (!pricesIncludeTaxes || !menu.taxRules) return null
  const category = new Map<string, MenuTaxCategory>(
    menu.items.map((item) => [item.id, item.taxCategory]),
  )
  const lines: { total: string; category: MenuTaxCategory }[] = []
  for (const line of check.lines) {
    const found = category.get(line.itemId)
    // An item gone from the saved menu: nothing to go on, so say only that taxes are included.
    if (!found) return null
    lines.push({ total: line.lineTotal, category: found })
  }
  return checkTaxes(lines, menu.taxRules)
}

// What a line says under its name: seat, options and the note.
export function lineDetail(line: Pick<PosCheckLine, 'seat' | 'modifiers' | 'note'>): string {
  return [
    line.seat === null ? 'Shared' : `Seat ${line.seat}`,
    ...line.modifiers.map((modifier) => modifier.name),
    ...(line.note ? [line.note] : []),
  ].join(' · ')
}

// The legend: how many tables are free, seated and waiting over 25 minutes.
export function legendCounts(states: readonly string[]) {
  return {
    free: states.filter((state) => state === 'free').length,
    seated: states.filter((state) => state === 'seated').length,
    waiting: states.filter((state) => state === 'waiting').length,
  }
}
