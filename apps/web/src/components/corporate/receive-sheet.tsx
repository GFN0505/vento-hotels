// Receive to city ledger (spec: "Receive to city ledger"): from a bank line (Cash › Matching, R),
// pick or accept the suggested account; from an account (Receive payment), pick one of the unmatched
// naira lines it could be, suggested first. The server's preview says what it owes and what it will
// owe after; the Allocate panel (Stage 5 brick 3) names the invoices the money pays, prefilled oldest
// first, with any WHT deducted. Receive ₦… with Undo for 8 seconds.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type AccountDetail,
  formatRateDate,
  newId,
  type ReceivableLine,
  type StatementLineView,
} from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { PageNote } from '@/components/shell/page-link'
import { useProperty } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { AccountPicker, type Picked } from './account-picker'
import { AllocatePanel } from './allocate-panel'
import { type AllocationDrafts, draftsFrom, rowsFrom } from './allocation-rows'
import { naira, owesLine, SUGGESTION_REASONS } from './format'

export const RECEIVE_OFFLINE = 'Receiving needs a connection.'

type From = { line: StatementLineView } | { account: AccountDetail }
type Props = { from: From; propertyId: string | undefined; onClose: () => void }

type Line = { id: string; date: string; account: string; narration: string; amount: string }

export function ReceiveSheet({ from, propertyId, onClose }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const { properties } = useProperty()
  const key = useRef(newId())
  const given = 'line' in from ? from.line : undefined
  const fixedAccount = 'account' in from ? from.account : undefined
  const suggestion = given?.cityLedger
  const [account, setAccount] = useState<Picked | undefined>(
    fixedAccount
      ? { id: fixedAccount.id, number: fixedAccount.number, name: fixedAccount.name }
      : suggestion
        ? { id: suggestion.accountId, number: suggestion.number, name: suggestion.name }
        : undefined,
  )
  const lines = useQuery({
    ...orpc.cityLedger.lines.queryOptions({
      input: { accountId: fixedAccount?.id ?? '', propertyId },
    }),
    enabled: Boolean(fixedAccount) && online,
  })
  const [picked, setPicked] = useState<string>()
  const lineItems = lines.data?.items ?? []
  const chosenLine: (Line & { entityName?: string }) | undefined = given
    ? given
    : (lineItems.find((l) => l.id === picked) ?? lineItems.find((l) => l.suggested))
  const suggestions = useQuery({
    ...orpc.cityLedger.suggestAccounts.queryOptions({ input: { lineId: given?.id ?? '' } }),
    enabled: Boolean(given) && online,
  })
  const preview = useQuery({
    ...orpc.cityLedger.preview.queryOptions({
      input: { lineId: chosenLine?.id ?? '', accountId: account?.id ?? '' },
    }),
    enabled: Boolean(chosenLine && account) && online,
    retry: false,
  })
  const p = preview.data
  const [drafts, setDrafts] = useState<AllocationDrafts>({})
  // A new preview (another line or account) starts again from its oldest-first suggestion.
  useEffect(() => setDrafts(p ? draftsFrom(p.invoices) : {}), [p])
  const out = p ? rowsFrom(p.invoices, drafts) : undefined
  const problem = out && 'problem' in out ? out.problem : undefined
  // The hotel it is received at: the one in view, or one of the line's company's hotels.
  const hotelId =
    propertyId ??
    properties.find((h) => h.status !== 'archived' && h.entityName === p?.entityName)?.id
  const receive = useMutation({
    mutationFn: () =>
      api.cityLedger.receive({
        idempotencyKey: key.current,
        lineId: chosenLine?.id ?? '',
        accountId: account?.id ?? '',
        propertyId: hotelId ?? '',
        allocations: out && 'rows' in out ? out.rows : [],
      }),
    onSuccess: (receipt) => {
      key.current = newId()
      const refresh = () => {
        for (const k of [orpc.corporate.key(), orpc.matching.key(), orpc.cityLedger.key()])
          void client.invalidateQueries({ queryKey: k })
      }
      refresh()
      toast.success(`${naira(receipt.amount)} received from ${receipt.accountName}`, {
        duration: Math.max(1, receipt.undoSeconds) * 1000,
        action: {
          label: 'Undo',
          onClick: () =>
            void api.cityLedger
              .undoReceipt({ idempotencyKey: newId(), receiptId: receipt.id })
              .then(() => {
                toast('Receipt undone')
                refresh()
              })
              .catch((error: unknown) => toast.error(problemMessage(error))),
        },
      })
      onClose()
    },
  })
  const amount = chosenLine?.amount
  const ready = Boolean(p && hotelId) && online && !preview.isFetching && !problem
  return (
    <Sheet
      open
      onClose={() => (receive.isPending ? undefined : onClose())}
      title={amount ? `Receive ${naira(amount)} to city ledger` : 'Receive to city ledger'}
      description={chosenLine ? lineWords(chosenLine) : 'Pick the bank line it came in on.'}
      footer={
        <>
          <span className="grow" />
          {!online ? <span className="text-sm text-text-3">{RECEIVE_OFFLINE}</span> : null}
          <Button onClick={onClose} disabled={receive.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!ready}
            loading={receive.isPending}
            onClick={() => receive.mutate()}
          >
            {amount ? `Receive ${naira(amount)}` : 'Receive'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {receive.isError ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(receive.error)}
          </p>
        ) : null}
        {fixedAccount ? (
          <LinePicker
            lines={lineItems}
            loading={lines.isPending && online}
            error={lines.isError ? problemMessage(lines.error) : undefined}
            chosen={chosenLine?.id}
            onPick={setPicked}
          />
        ) : (
          <AccountPicker
            label="Corporate account"
            propertyId={propertyId ?? hotelId ?? properties[0]?.id ?? ''}
            value={account}
            onChange={setAccount}
            disabled={!online}
            suggested={(suggestions.data?.items ?? []).map((s) => ({
              id: s.accountId,
              number: s.number,
              name: s.name,
              why: SUGGESTION_REASONS[s.reason],
            }))}
          />
        )}
        <section aria-label="What it pays" className="flex flex-col gap-3">
          {!chosenLine || !account ? null : preview.isPending ? (
            <span
              role="status"
              aria-label="Working out what it pays"
              className="h-24 animate-pulse rounded-sm bg-surface-2"
            />
          ) : preview.isError ? (
            <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
              {problemMessage(preview.error)}
            </p>
          ) : p ? (
            <>
              <p className="num rounded-sm bg-surface-2 px-3 py-2.5 font-medium ring-1 ring-border">
                {owesLine(p)}
              </p>
              <AllocatePanel
                receipt={p.line.amount}
                invoices={p.invoices}
                drafts={drafts}
                onChange={setDrafts}
                disabled={receive.isPending}
              />
              {problem ? (
                <p role="alert" className="text-sm text-ro">
                  {problem}
                </p>
              ) : null}
            </>
          ) : null}
        </section>
      </div>
    </Sheet>
  )
}

// "Zenith ••••4471 · 24 Nov · ACME ENERGY LTD PYT KHL-000118"
const lineWords = (line: Line) =>
  [line.account, formatRateDate(line.date, false), line.narration].filter(Boolean).join(' · ')

function LinePicker({
  lines,
  loading,
  error,
  chosen,
  onPick,
}: {
  lines: readonly ReceivableLine[]
  loading: boolean
  error: string | undefined
  chosen: string | undefined
  onPick: (id: string) => void
}) {
  if (loading) {
    return (
      <span
        role="status"
        aria-label="Loading bank lines"
        className="h-32 animate-pulse rounded-sm bg-surface-2"
      />
    )
  }
  if (error)
    return (
      <p role="alert" className="text-ro">
        {error}
      </p>
    )
  if (lines.length === 0) {
    return (
      <p role="status" className="rounded-sm bg-surface-2 px-3 py-2.5 text-text-2">
        No unmatched naira bank lines to receive.{' '}
        <PageNote
          page="matching"
          text="Import the latest bank statement in Cash › Matching first."
          ask="Ask finance to import the latest bank statement first."
          newTab
        />
      </p>
    )
  }
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium text-text-2">Bank line</legend>
      <div className="flex max-h-80 flex-col divide-y divide-border overflow-y-auto rounded-sm ring-1 ring-border">
        {lines.map((line) => (
          <label
            key={line.id}
            className={cn(
              'flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-surface-2/60',
              chosen === line.id && 'bg-pri-soft hover:bg-pri-soft',
            )}
          >
            <input
              type="radio"
              name="line"
              checked={chosen === line.id}
              onChange={() => onPick(line.id)}
              className="mt-1 size-4 accent-[var(--pri)]"
            />
            <span className="flex min-w-0 grow flex-col">
              <span className="break-words font-medium">{line.narration}</span>
              <span className="num text-sm text-text-2">
                {line.account} · {formatRateDate(line.date, false)} · {line.entityName}
                {line.suggested ? ' · Suggested' : ''}
              </span>
            </span>
            <span className="num flex-none font-semibold">{naira(line.amount)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
