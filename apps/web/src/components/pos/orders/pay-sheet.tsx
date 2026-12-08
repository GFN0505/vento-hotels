// Take payment on a billed check (spec: docs/specs/stage-3-bills-and-payments.md, design #11
// POSPay): cash (with the change to give), a POS terminal with the slip's RRN, or a bank transfer
// with its session reference, in naira on the cashier's open shift. Part payments are fine; the check
// closes when nothing is left. It queues in the outbox like every POS command, so it works offline;
// a transfer says Not confirmed until it is matched. The receipt prints as the payment is taken.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  changeDue,
  dec,
  METHOD_WORDS,
  newId,
  owedOf,
  type PosCheck,
  type PosPayMethod,
  rrnSchema,
  toAmount,
  totalWords,
  transferReferenceSchema,
} from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'
import { orpc } from '@/lib/api'
import { useOnline } from '@/offline/connection'
import { printReceipt } from './bill-print'
import type { PosCommands } from './use-pos'

type Props = {
  check: PosCheck
  tableName: string
  where: { outlet: string; table: string; timeZone: string }
  propertyId: string
  commands: PosCommands
  onClose: () => void
  onDone: () => void
}

const clean = (value: string) => value.replace(/[^\d.]/g, '')

export function PaySheet({
  check,
  tableName,
  where,
  propertyId,
  commands,
  onClose,
  onDone,
}: Props) {
  const online = useOnline()
  const options = useQuery(orpc.payments.options.queryOptions({ input: { propertyId } }))
  const data = options.data
  const owed = owedOf(check)
  const [method, setMethod] = useState<PosPayMethod>('cash')
  const [amount, setAmount] = useState(owed)
  const [terminalId, setTerminalId] = useState('')
  const [reference, setReference] = useState('')
  const [sender, setSender] = useState('')
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  const methods = [
    { value: 'cash' as const, label: 'Cash', on: data?.cash.on ?? true },
    { value: 'pos_terminal' as const, label: 'POS terminal', on: data?.pos.on ?? true },
    { value: 'bank_transfer' as const, label: 'Transfer', on: data?.transfer.on ?? true },
  ].filter((row) => row.on)
  const terminals = data?.pos.terminals ?? []
  const received = clean(amount)
  // Cash can be more than is owed: the check takes what it owes and the screen says the change.
  const applied = method === 'cash' && dec(received || '0').greaterThan(owed) ? owed : received
  const change = method === 'cash' ? changeDue(received || '0', owed) : '0.00'

  const submit = async () => {
    const value = dec(applied || '0')
    if (value.lessThanOrEqualTo(0)) return setProblem('Enter an amount.')
    if (value.greaterThan(owed)) return setProblem(`Only ${totalWords(owed)} is left to pay.`)
    let ref: string | null = null
    if (method === 'pos_terminal') {
      if (!terminalId) return setProblem('Pick a terminal.')
      const rrn = rrnSchema.safeParse(reference)
      if (!rrn.success) return setProblem('Enter the 12-digit RRN from the slip.')
      ref = rrn.data
    }
    if (method === 'bank_transfer') {
      const parsed = transferReferenceSchema.safeParse(reference)
      if (!parsed.success) return setProblem("Enter the transfer's session reference.")
      ref = parsed.data
    }
    setBusy(true)
    const id = newId()
    const line = {
      id,
      method,
      amount: toAmount(value),
      reference: ref,
      posTerminalId: method === 'pos_terminal' ? terminalId : null,
      senderName: method === 'bank_transfer' && sender.trim() ? sender.trim() : null,
    }
    await commands.pay(check, tableName, [line])
    const after: PosCheck = {
      ...check,
      payments: [
        ...check.payments,
        {
          id,
          method,
          amount: line.amount,
          reference: ref,
          terminal: terminals.find((row) => row.id === terminalId)?.label ?? null,
          notConfirmed: method === 'bank_transfer',
          byName: '',
          at: new Date().toISOString(),
        },
      ],
    }
    const settled = owedOf(after) === '0.00'
    if (settled) printReceipt({ ...after, status: 'paid' }, where)
    toast.success(
      settled
        ? change !== '0.00'
          ? `Paid. Give ${totalWords(change)} change.`
          : 'Paid. Receipt printed.'
        : `${totalWords(line.amount)} taken. ${totalWords(owedOf(after))} left to pay.`,
    )
    onDone()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Take payment"
      description={
        <span className="num">
          Table {tableName} · {totalWords(owed)} left to pay
        </span>
      }
      footer={
        <>
          <Button size="xl" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="xl"
            variant="primary"
            loading={busy}
            disabled={options.isPending && online}
            onClick={() => void submit()}
          >
            Take {totalWords(toAmount(dec(applied || '0')))}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {data && !data.shift && online ? (
          <p role="alert" className="text-ro">
            Open a shift to take payments.{' '}
            <Link to="/cash" className="font-medium underline">
              Open a shift
            </Link>
          </p>
        ) : null}
        <Segmented
          label="Method"
          hideLabel
          value={method}
          options={methods}
          onChange={(value) => {
            setMethod(value)
            setProblem(undefined)
          }}
        />
        <Field
          label={method === 'cash' ? 'Cash received' : 'Amount'}
          inputMode="decimal"
          prefix="₦"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        {method === 'cash' && change !== '0.00' ? (
          <p className="num font-medium">Give {totalWords(change)} change</p>
        ) : null}
        {method === 'pos_terminal' ? (
          <>
            <SelectField
              label="Terminal"
              value={terminalId}
              onChange={(event) => setTerminalId(event.target.value)}
              placeholder={
                terminals.length ? 'Pick a terminal' : 'Terminals load when you are online'
              }
              options={terminals.map((row) => ({ value: row.id, label: row.label }))}
            />
            <Field
              label="RRN from the slip"
              inputMode="numeric"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </>
        ) : null}
        {method === 'bank_transfer' ? (
          <>
            <Field
              label="Session reference"
              hint={
                data?.transfer.accounts[0]
                  ? `Into ${data.transfer.accounts[0].label}. Shows Not confirmed until it is matched.`
                  : 'Shows Not confirmed until it is matched.'
              }
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
            <Field
              label="Sender's name (optional)"
              value={sender}
              onChange={(event) => setSender(event.target.value)}
            />
          </>
        ) : null}
        {problem ? (
          <p role="alert" className="text-ro">
            {problem}
          </p>
        ) : null}
        <span className="sr-only">{METHOD_WORDS[method]}</span>
      </div>
    </Dialog>
  )
}
