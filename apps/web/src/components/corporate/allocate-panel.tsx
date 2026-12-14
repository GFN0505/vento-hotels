// The Allocate panel (Stage 5 brick 3, "User flow" 1–3): each open invoice with what is open and an
// amount field, prefilled oldest first; WHT deducted per invoice with its certificate number or
// Awaited; the footer line "Allocated ₦… · Unallocated ₦…". Used by the receive sheet and by
// Allocate / Change allocation on a receipt. Controlled, so each sheet owns its submit.
import { dec, formatRateDate, type OpenInvoice, toAmount } from '@vento/shared'
import { Input } from '@/components/ui/field'
import { cn } from '@/lib/cn'
import { allocatedLine, cleanAmount, naira } from './format'

export type AllocationDraft = {
  amount: string
  wht: boolean
  whtAmount: string
  certificate: string
  awaited: boolean
}
export type AllocationDrafts = Record<string, AllocationDraft>

// What the panel starts with: this receipt's allocation now plus the oldest-first suggestion.
export function draftsFrom(invoices: readonly OpenInvoice[]): AllocationDrafts {
  const drafts: AllocationDrafts = {}
  for (const invoice of invoices) {
    const start = dec(invoice.current).plus(invoice.suggested)
    drafts[invoice.id] = {
      amount: start.greaterThan(0) ? toAmount(start) : '',
      wht: invoice.currentWht !== null,
      whtAmount: invoice.currentWht?.amount ?? '',
      certificate: invoice.currentWht?.certificateNumber ?? '',
      awaited: invoice.currentWht ? invoice.currentWht.certificateNumber === null : true,
    }
  }
  return drafts
}

export type AllocationRowOut = {
  invoiceId: string
  amount: string
  wht?: { amount: string; certificateNumber: string | null } | null
}

// The rows to send, or the first problem to show.
export function rowsFrom(
  invoices: readonly OpenInvoice[],
  drafts: AllocationDrafts,
): { rows: AllocationRowOut[] } | { problem: string } {
  const rows: AllocationRowOut[] = []
  for (const invoice of invoices) {
    const draft = drafts[invoice.id]
    if (!draft) continue
    const amount = cleanAmount(draft.amount)
    if (amount === null) return { problem: `Enter an amount like 540,000.00 on ${invoice.label}.` }
    let wht: AllocationRowOut['wht'] = null
    if (draft.wht) {
      const whtAmount = cleanAmount(draft.whtAmount)
      if (!whtAmount || dec(whtAmount).lessThanOrEqualTo(0)) {
        return { problem: `Enter the WHT deducted on ${invoice.label}.` }
      }
      const certificate = draft.certificate.trim()
      if (!draft.awaited && !certificate) {
        return { problem: `Enter the certificate number on ${invoice.label}, or tick Awaited.` }
      }
      wht = { amount: whtAmount, certificateNumber: draft.awaited ? null : certificate }
    }
    if ((amount === '' || dec(amount).isZero()) && !wht) continue
    rows.push({ invoiceId: invoice.id, amount: amount || '0', wht })
  }
  return { rows }
}

type Props = {
  receipt: string
  invoices: readonly OpenInvoice[]
  drafts: AllocationDrafts
  onChange: (drafts: AllocationDrafts) => void
  disabled?: boolean
}

export function AllocatePanel({ receipt, invoices, drafts, onChange, disabled }: Props) {
  const set = (id: string, patch: Partial<AllocationDraft>) => {
    const current = drafts[id]
    if (current) onChange({ ...drafts, [id]: { ...current, ...patch } })
  }
  if (invoices.length === 0) {
    return (
      <p role="status" className="rounded-sm bg-surface-2 px-3 py-2.5 text-text-2">
        Nothing open on this account. The receipt stays unallocated.
      </p>
    )
  }
  const footer = allocatedLine(
    receipt,
    invoices.map((i) => drafts[i.id]?.amount ?? ''),
  )
  const over = footer.includes('more than the receipt')
  return (
    <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
      <legend className="mb-1.5 text-[11px] leading-4 font-semibold tracking-[0.05em] text-text-3 uppercase">
        Allocate
      </legend>
      <ul className="flex flex-col divide-y divide-border rounded-sm ring-1 ring-border">
        {invoices.map((invoice) => {
          const draft = drafts[invoice.id]
          if (!draft) return null
          const amountId = `allocate-${invoice.id}`
          return (
            <li key={invoice.id} className="flex flex-col gap-2 px-3 py-2.5">
              <div className="flex flex-wrap items-end gap-x-3 gap-y-1.5">
                <label htmlFor={amountId} className="flex min-w-0 grow flex-col">
                  <span className="num font-medium break-words">{invoice.label}</span>
                  <span className="num text-sm text-text-3">
                    {[
                      formatRateDate(invoice.issueDate, false),
                      invoice.hotelName,
                      `${naira(invoice.open)} open`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </label>
                <Input
                  id={amountId}
                  inputMode="decimal"
                  autoComplete="off"
                  value={draft.amount}
                  placeholder="0.00"
                  aria-invalid={cleanAmount(draft.amount) === null || undefined}
                  onChange={(event) => set(invoice.id, { amount: event.target.value })}
                  className="num h-11 w-40 text-right lg:h-9"
                />
              </div>
              <label className="flex w-fit items-center gap-2 text-sm text-text-2">
                <input
                  type="checkbox"
                  checked={draft.wht}
                  onChange={(event) => set(invoice.id, { wht: event.target.checked })}
                  className="size-4 accent-[var(--pri)]"
                />
                WHT deducted
              </label>
              {draft.wht ? (
                <div className="flex flex-wrap items-end gap-3 pl-6">
                  <label
                    htmlFor={`${amountId}-wht`}
                    className="flex flex-col gap-1 text-sm font-medium text-text-2"
                  >
                    WHT amount
                    <Input
                      id={`${amountId}-wht`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={draft.whtAmount}
                      placeholder="0.00"
                      onChange={(event) => set(invoice.id, { whtAmount: event.target.value })}
                      className="num h-11 w-36 text-right lg:h-9"
                    />
                  </label>
                  <label
                    htmlFor={`${amountId}-certificate`}
                    className="flex min-w-40 grow flex-col gap-1 text-sm font-medium text-text-2"
                  >
                    Certificate number
                    <Input
                      id={`${amountId}-certificate`}
                      autoComplete="off"
                      value={draft.awaited ? '' : draft.certificate}
                      disabled={draft.awaited}
                      onChange={(event) => set(invoice.id, { certificate: event.target.value })}
                      className="num h-11 lg:h-9"
                    />
                  </label>
                  <label className="flex h-11 items-center gap-2 text-sm text-text-2 lg:h-9">
                    <input
                      type="checkbox"
                      checked={draft.awaited}
                      onChange={(event) => set(invoice.id, { awaited: event.target.checked })}
                      className="size-4 accent-[var(--pri)]"
                    />
                    Awaited
                  </label>
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
      <p
        aria-live="polite"
        className={cn(
          'num rounded-sm px-3 py-2 text-sm font-medium',
          over ? 'bg-ro-bg text-ro' : 'bg-surface-2 text-text',
        )}
      >
        {footer}
      </p>
    </fieldset>
  )
}
