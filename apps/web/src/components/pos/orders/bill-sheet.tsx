// The bill (spec: docs/specs/stage-3-bills-and-payments.md, design #11 POSPay): what the guests owe,
// what the total includes (service charge, VAT and consumption tax as Includes lines, D10), Print bill (the first print bills the check; every later one says REPRINT
// · copy n), Split, Merge, and Take payment for a cashier. Everything works from the tablet's own
// copy of the check, so it prints and queues offline.
import {
  billTitle,
  dec,
  INCLUDES_WORDS,
  includesLineWords,
  METHOD_WORDS,
  owedOf,
  owedWords,
  type PosCheck,
  type PosMenu,
  totalWords,
} from '@vento/shared'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { StatusBadge } from '@/components/ui/status-badge'
import { useMe } from '@/lib/me'
import { printBill } from './bill-print'
import { MergeDialog } from './merge-dialog'
import { billTaxes, lineDetail, type ShownFloor } from './order-model'
import { PaySheet } from './pay-sheet'
import { RoomSheet } from './room-sheet'
import { SplitDialog } from './split-dialog'
import type { PosCommands } from './use-pos'

type Props = {
  floor: ShownFloor
  check: PosCheck
  menu: PosMenu
  place: string
  timeZone: string
  propertyId: string
  commands: PosCommands
  onClose: () => void
}

export function BillSheet({
  floor,
  check: given,
  menu,
  place,
  timeZone,
  propertyId,
  commands,
  onClose,
}: Props) {
  const [next, setNext] = useState<'split' | 'merge' | 'pay' | 'room'>()
  const includesId = useId()
  const can = useMe().can
  const canPay = can('payment.take')
  const canRoom = can('pos.post_to_room')
  const where = { outlet: floor.outlet.name, place, timeZone }
  // The check with what its total includes: the server's once billed, else worked out here.
  const check = { ...given, taxes: billTaxes(given, menu, floor.outlet.pricesIncludeTaxes) }
  const part = check.payments.length > 0
  const billed = check.status === 'billed'

  const print = async () => {
    await commands.bill(check, place)
    // What the printed bill says: this print counted, and the check billed.
    printBill(
      {
        ...check,
        status: 'billed',
        billCopies: check.billCopies + 1,
        billedAt: check.billedAt ?? new Date().toISOString(),
      },
      where,
    )
  }

  return (
    <>
      <Dialog
        open={next === undefined}
        onClose={onClose}
        title={`Bill · ${place}`}
        description={
          <span className="num">
            {check.number ? billTitle(check) : 'Saved on this device'}
            {billed ? ' · billed' : ''}
          </span>
        }
        footer={
          <>
            <Button
              size="xl"
              onClick={() => setNext('split')}
              disabled={part || check.lines.length < 2}
            >
              Split
            </Button>
            <Button size="xl" onClick={() => setNext('merge')} disabled={part}>
              Merge
            </Button>
            <Button
              size="xl"
              variant={canPay && billed ? 'default' : 'primary'}
              disabled={check.lines.length === 0 || part}
              onClick={() => void print()}
            >
              {billed ? 'Print again' : 'Print bill'}
            </Button>
            {canRoom ? (
              <Button size="xl" disabled={!billed || part} onClick={() => setNext('room')}>
                Post to room
              </Button>
            ) : null}
            {canPay ? (
              <Button
                size="xl"
                variant="primary"
                disabled={!billed && !part}
                onClick={() => setNext('pay')}
              >
                Take payment
              </Button>
            ) : null}
          </>
        }
      >
        <ul className="flex flex-col divide-y divide-border">
          {check.lines.map((line) => (
            <li key={line.id} className="flex gap-2 py-2">
              <span className="num w-6 flex-none font-semibold">{line.quantity}</span>
              <span className="min-w-0 grow">
                <span className="block">{line.name}</span>
                <span className="block text-sm text-text-3">{lineDetail(line)}</span>
              </span>
              <span className="num">{totalWords(line.lineTotal)}</span>
            </li>
          ))}
        </ul>
        <div className="num mt-3 flex flex-col gap-1 border-t border-border pt-3">
          {/* Before taxes + the includes lines (+ rounding) = the total: the bill ties out. */}
          {check.taxes?.lines.length ? (
            <span className="flex justify-between text-sm text-text-2">
              <span>Before taxes</span>
              <span>{totalWords(check.taxes.net)}</span>
            </span>
          ) : null}
          <span className="flex justify-between text-lg font-semibold">
            <span>Total</span>
            <span>{totalWords(check.total)}</span>
          </span>
          {check.taxes?.lines.length ? (
            <div className="flex flex-col gap-1 text-sm text-text-2">
              <span id={includesId} className="text-text-3">
                Includes
              </span>
              <dl aria-labelledby={includesId} className="flex flex-col gap-1">
                {check.taxes.lines.map((line) => (
                  <div key={line.taxId ?? line.name} className="flex justify-between gap-3">
                    <dt>{includesLineWords(line)}</dt>
                    <dd>{totalWords(line.amount)}</dd>
                  </div>
                ))}
                {dec(check.taxes.rounding).isZero() ? null : (
                  <div className="flex justify-between gap-3">
                    <dt>Rounding</dt>
                    <dd>{totalWords(check.taxes.rounding)}</dd>
                  </div>
                )}
              </dl>
            </div>
          ) : (
            <span className="text-sm text-text-3">{INCLUDES_WORDS}</span>
          )}
        </div>
        {part ? (
          <ul className="num mt-3 flex flex-col gap-1 border-t border-border pt-3 text-sm">
            {check.payments.map((payment) => (
              <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {METHOD_WORDS[payment.method]}
                  {payment.reference ? ` · ${payment.reference}` : ''} · {payment.byName}
                </span>
                <span className="flex items-center gap-2">
                  {payment.notConfirmed ? (
                    <StatusBadge tone="amber">Not confirmed</StatusBadge>
                  ) : null}
                  {totalWords(payment.amount)}
                </span>
              </li>
            ))}
            <li className="flex justify-between font-semibold">
              <span>{owedWords(check)}</span>
              <span>{totalWords(owedOf(check))}</span>
            </li>
          </ul>
        ) : null}
      </Dialog>
      {next === 'split' ? (
        <SplitDialog
          check={check}
          place={place}
          commands={commands}
          onClose={() => setNext(undefined)}
          onDone={onClose}
        />
      ) : null}
      {next === 'merge' ? (
        <MergeDialog
          floor={floor}
          check={check}
          place={place}
          commands={commands}
          onClose={() => setNext(undefined)}
          onDone={onClose}
        />
      ) : null}
      {next === 'room' ? (
        <RoomSheet
          check={check}
          place={place}
          where={where}
          propertyId={propertyId}
          commands={commands}
          onClose={() => setNext(undefined)}
          onDone={onClose}
        />
      ) : null}
      {next === 'pay' ? (
        <PaySheet
          check={check}
          place={place}
          where={where}
          propertyId={propertyId}
          commands={commands}
          onClose={() => setNext(undefined)}
          onDone={onClose}
        />
      ) : null}
    </>
  )
}
