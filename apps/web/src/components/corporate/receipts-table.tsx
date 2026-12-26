// Payments received (spec: "Account page"): Received, From (the bank account masked, the narration),
// Amount, Received by, Applied to (the stored allocation, with any WHT and what is Unallocated), with
// Allocate / Change allocation (Stage 5 brick 3) and Reverse receipt. Reversed receipts stay, muted,
// with who reversed them and why.

import { useQuery } from '@tanstack/react-query'
import { dec, formatRateDate, type ReceiptRow } from '@vento/shared'
import { Banknote } from 'lucide-react'
import { useState } from 'react'
import { TD, TH } from '@/components/settings/table-styles'
import { PageLink } from '@/components/shell/page-link'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { AllocateSheet } from './allocate-sheet'
import { naira, shortName, whtWords } from './format'
import { ReverseReceipt } from './reverse-receipt'
import { NEEDS_CONNECTION } from './search'
import { ListSkeleton, LoadProblem } from './states'

const PAGE_SIZE = 20

type Props = {
  accountId: string
  accountName: string
  propertyId: string | undefined
  entityId: string | undefined
  page: number
  online: boolean
  onPage: (page: number) => void
}

export function ReceiptsTable(props: Props) {
  const { accountId, propertyId, entityId, page, online, accountName } = props
  const [reversing, setReversing] = useState<ReceiptRow>()
  const [allocating, setAllocating] = useState<ReceiptRow>()
  const list = useQuery({
    ...orpc.corporate.receipts.queryOptions({
      input: { accountId, propertyId, entityId, page, pageSize: PAGE_SIZE },
    }),
    placeholderData: (previous) => previous,
  })
  return (
    <Card className="overflow-hidden">
      <div className="flex items-baseline justify-between gap-2 border-b border-border px-5 py-3">
        <h2 className="text-[15px] font-semibold">Payments received</h2>
        {list.data ? <span className="num text-sm text-text-3">{list.data.total}</span> : null}
      </div>
      {list.isPending ? (
        <ListSkeleton bare />
      ) : !list.data ? (
        <LoadProblem
          error={list.error}
          fallback="Payments received didn't load. Nothing changed. Try again."
          onRetry={() => list.refetch()}
          retrying={list.isFetching}
        />
      ) : list.data.items.length === 0 ? (
        <p className="flex items-center gap-3 px-5 py-6 text-text-2">
          <Banknote className="size-5 flex-none text-text-3" aria-hidden="true" />
          <span>
            No payments received yet. Receive {shortName(accountName)}'s transfers from{' '}
            <PageLink page="matching" />.
          </span>
        </p>
      ) : (
        <>
          <ScrollRegion label="Payments received" className="md:overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-left max-md:block">
              <thead className="max-md:sr-only">
                <tr>
                  <th scope="col" className={cn(TH, 'pl-5')}>
                    Received
                  </th>
                  <th scope="col" className={TH}>
                    From
                  </th>
                  <th scope="col" className={cn(TH, 'text-right')}>
                    Amount
                  </th>
                  <th scope="col" className={cn(TH, 'max-lg:hidden')}>
                    Received by
                  </th>
                  <th scope="col" className={TH}>
                    Applied to
                  </th>
                  <th scope="col" className={cn(TH, 'pr-5')}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="max-md:block max-md:divide-y max-md:divide-border">
                {list.data.items.map((receipt) => {
                  const reversed = receipt.reversed
                  return (
                    <tr
                      key={receipt.id}
                      className={cn(
                        'max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 md:[&>td]:border-b md:[&>td]:border-border md:last:[&>td]:border-0',
                        reversed && 'text-text-3',
                      )}
                    >
                      <td className={cn(TD, 'num pl-5 whitespace-nowrap')}>
                        {formatRateDate(receipt.receivedOn)}
                      </td>
                      <td className={cn(TD, 'max-md:basis-full')}>
                        <span className="num block font-medium">{receipt.from}</span>
                        <span className="block text-sm break-words text-text-3">
                          {receipt.narration}
                        </span>
                      </td>
                      <td
                        className={cn(
                          TD,
                          'num text-right font-medium whitespace-nowrap',
                          reversed && 'line-through',
                        )}
                      >
                        {naira(receipt.amount)}
                      </td>
                      <td className={cn(TD, 'text-text-2 max-lg:hidden')}>{receipt.byName}</td>
                      <td className={cn(TD, 'num text-sm max-md:basis-full')}>
                        {reversed ? (
                          <span className="text-text-2">
                            Reversed by {reversed.byName} · {reversed.reason}
                          </span>
                        ) : (
                          <AppliedTo receipt={receipt} />
                        )}
                      </td>
                      <td className={cn(TD, 'pr-5 text-right max-md:ml-auto')}>
                        <span className="flex justify-end gap-1">
                          {receipt.canAllocate && !reversed ? (
                            <Button
                              size="sm"
                              className="max-lg:h-11"
                              disabled={!online}
                              title={online ? undefined : NEEDS_CONNECTION}
                              onClick={() => setAllocating(receipt)}
                            >
                              {receipt.appliedTo.length || receipt.wht.length
                                ? 'Change allocation'
                                : 'Allocate'}
                            </Button>
                          ) : null}
                          {receipt.canReverse && !reversed ? (
                            <Button
                              size="sm"
                              variant="danger"
                              className="max-lg:h-11"
                              disabled={!online}
                              title={online ? undefined : NEEDS_CONNECTION}
                              onClick={() => setReversing(receipt)}
                            >
                              Reverse receipt
                            </Button>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </ScrollRegion>
          <div className="border-t border-border px-5 py-2 empty:hidden">
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={list.data.total}
              onPage={props.onPage}
            />
          </div>
        </>
      )}
      {allocating ? (
        <AllocateSheet
          source={{ receiptId: allocating.id }}
          onClose={() => setAllocating(undefined)}
        />
      ) : null}
      {reversing ? (
        <ReverseReceipt
          receiptId={reversing.id}
          amount={reversing.amount}
          accountName={accountName}
          onClose={() => setReversing(undefined)}
        />
      ) : null}
    </Card>
  )
}

// "KHL-000120 · ₦540,000.00, WHT ₦75,000.00 · Awaited on KHL-000131", then "₦… unallocated".
function AppliedTo({ receipt }: { receipt: ReceiptRow }) {
  const parts = receipt.appliedTo.map((applied) => `${applied.number} · ${naira(applied.amount)}`)
  const wht = receipt.wht.map((w) => `${whtWords(w)} on ${w.number}`)
  const unallocated = dec(receipt.unallocated).greaterThan(0)
  if (!parts.length && !wht.length) {
    return <span className="text-text-3">{naira(receipt.unallocated)} unallocated</span>
  }
  return (
    <>
      {[...parts, ...wht].join(', ')}
      {unallocated ? (
        <span className="block text-am">{naira(receipt.unallocated)} unallocated</span>
      ) : null}
    </>
  )
}
