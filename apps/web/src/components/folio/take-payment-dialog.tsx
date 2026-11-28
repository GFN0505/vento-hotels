// Take payment (design #31 DlgPayment, spec "Take payment"): up to three methods in one step, on the
// person's own open shift here; the button names what's taken ("Take ₦14,500.00 by POS"). Offline,
// cash, POS and transfers are kept on this device and sync later ("Will sync"); the server re-checks
// everything, with its own FX rate.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { dec, type FolioLetter, newId, type Taken, toAmount } from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { orpc } from '@/lib/api'
import { isConnectionProblem, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { enqueue } from '@/offline/outbox'
import { type Line, linesFigures, naira, takeLabel } from './format'
import { lineProblem, newLine, PaymentLines, toInput } from './payment-lines'

type Props = {
  stayId: string
  letter: FolioLetter
  propertyId: string
  businessDate: string
  // What this folio owes now (≤ 0 for a deposit or credit).
  balance: string
  // The first line's amount: the balance, or the deposit still due.
  suggested: string
  title: string
  context: string
  onClose: () => void
  onTaken?: (taken: Taken | null) => void
}

export function TakePaymentDialog(props: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const me = useMe()
  const options = useQuery(
    orpc.payments.options.queryOptions({ input: { propertyId: props.propertyId } }),
  )
  const [lines, setLines] = useState<Line[]>([])
  const [problems, setProblems] = useState<Record<string, string | undefined>>({})
  const [failure, setFailure] = useState<string>()
  const key = useRef(newId())
  useEffect(() => {
    if (options.data && lines.length === 0) {
      setLines([
        newLine(options.data, dec(props.suggested).greaterThan(0) ? toAmount(props.suggested) : ''),
      ])
    }
  }, [options.data, lines.length, props.suggested])
  const take = useMutation(orpc.payments.take.mutationOptions())
  const figures = linesFigures(lines, options.data, props.balance)
  const paying = toAmount(figures.reduce((sum, f) => sum.plus(f.appliedNgn), dec('0')))
  const after = toAmount(dec(props.balance).minus(paying))
  const shift = options.data?.shift

  const submit = async () => {
    const found = Object.fromEntries(lines.map((line) => [line.id, lineProblem(line)]))
    setProblems(found)
    if (Object.values(found).some(Boolean) || !shift || take.isPending) return
    setFailure(undefined)
    const input = {
      idempotencyKey: key.current,
      stayId: props.stayId,
      letter: props.letter,
      lines: toInput(lines),
      occurredAt: new Date().toISOString(),
      businessDate: props.businessDate,
    }
    const label = takeLabel(lines, figures).replace(/^Take /, '')
    const queue = async () => {
      await enqueue({
        kind: 'payments.take',
        input,
        memberId: me.data?.member.id ?? '',
        shiftId: shift.id,
        propertyId: props.propertyId,
        label: `${label} · ${props.context}`,
      })
      toast(`${label} taken · Will sync`)
      props.onTaken?.(null)
      props.onClose()
    }
    if (!online) return queue()
    try {
      const taken = await take.mutateAsync(input)
      key.current = newId()
      void client.invalidateQueries({ queryKey: orpc.folios.key() })
      void client.invalidateQueries({ queryKey: orpc.frontDesk.key() })
      void client.invalidateQueries({ queryKey: orpc.checkOut.key() })
      void client.invalidateQueries({ queryKey: orpc.deposits.key() })
      const first = taken.payments[0]
      const change = taken.payments.reduce((sum, p) => sum.plus(p.changeNgn), dec('0'))
      toast.success(
        change.greaterThan(0)
          ? `${label.split(' · ')[0]} taken · ${naira(toAmount(change))} change`
          : first?.terminalLabel
            ? `${naira(paying)} taken · POS · ${first.terminalLabel}`
            : `${naira(paying)} taken`,
      )
      for (const note of taken.notes) toast(note)
      props.onTaken?.(taken)
      props.onClose()
    } catch (error) {
      if (isConnectionProblem(error as { status?: number })) return queue()
      setFailure(problemMessage(error))
    }
  }

  return (
    <Dialog
      open
      onClose={props.onClose}
      title={props.title}
      description={`${props.context} · ${
        dec(props.balance).greaterThan(0)
          ? `balance ${naira(props.balance)}`
          : dec(props.balance).isZero()
            ? 'settled'
            : `credit ${naira(toAmount(dec(props.balance).abs()))}`
      }`}
      className="max-w-[640px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="num text-sm text-text-2">
            Paying {naira(paying)} · Balance after {naira(after)}
          </span>
          <span className="flex gap-2">
            <Button className="max-lg:h-11" onClick={props.onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="max-lg:h-11"
              loading={take.isPending}
              disabled={!shift || lines.length === 0}
              onClick={() => void submit()}
            >
              {takeLabel(lines, figures)}
            </Button>
          </span>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        onKeyDown={(event) => {
          if (event.shiftKey && event.key === 'A' && lines.length < 3 && options.data) {
            event.preventDefault()
            setLines([...lines, newLine(options.data, '')])
          }
        }}
      >
        {failure ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {failure}
          </p>
        ) : null}
        {!online ? (
          <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
            Offline. This payment saves on this computer and syncs later.
          </p>
        ) : null}
        {options.isPending ? (
          <span
            role="status"
            aria-label="Loading payment methods"
            className="h-32 animate-pulse rounded-sm bg-surface-2"
          />
        ) : options.isError || !options.data ? (
          <p role="alert" className="text-ro">
            {problemMessage(options.error)}
          </p>
        ) : !shift ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-2 rounded-sm bg-am-bg px-3 py-3 text-am"
          >
            <span>
              {options.data.shiftElsewhere
                ? `Your shift ${options.data.shiftElsewhere.number} is open at ${options.data.shiftElsewhere.hotelName}. Payments here need a shift here.`
                : 'Open a shift to take payments.'}
            </span>
            {options.data.shiftElsewhere ? null : (
              <Link
                to="/cash"
                className="inline-flex h-11 items-center rounded-sm border border-border-strong bg-surface px-3 font-medium text-text hover:bg-surface-2 lg:h-8"
              >
                Open cashier shift
              </Link>
            )}
          </div>
        ) : (
          <>
            <PaymentLines
              options={options.data}
              balance={props.balance}
              lines={lines}
              onChange={setLines}
              problems={problems}
            />
            <p className="text-sm text-text-3">
              On your shift {shift.number} · {shift.drawerName}. Saved to the audit trail with your
              name and device.
            </p>
          </>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
