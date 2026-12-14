// What Debit and Credit mean, in plain words, once per screen that shows them (the journal, New
// journal, Trial balance, Account detail). A disclosure rather than a hover tooltip: it works by
// touch and keyboard, and stays out of the way of finance, who don't need it.
import { CircleHelp } from 'lucide-react'
import { cn } from '@/lib/cn'

export const DEBIT_CREDIT_WORDS =
  'Every entry has two sides that add up to the same amount: debits on one, credits on the other. For cash and bank, a debit is money in and a credit is money out. Income, and what the company owes (like VAT), go up with a credit; costs go up with a debit.'

export function DebitCreditHint({ className }: { className?: string }) {
  return (
    <details className={cn('text-sm text-text-2', className)}>
      <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 font-medium text-pri-ink lg:min-h-0">
        <CircleHelp className="size-3.5 flex-none" aria-hidden="true" />
        What do debit and credit mean?
      </summary>
      <p className="mt-1 max-w-prose">{DEBIT_CREDIT_WORDS}</p>
    </details>
  )
}
