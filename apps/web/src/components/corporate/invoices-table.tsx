// Invoices (spec: "Account page"): Number, Issued, Due, Guest and stay (or "Opening balance ·
// VI/2610/0214"), Hotel, Amount, Open, Status, with Print invoice (one audited print each press) and
// Open folio. Paged on the server, 20 a page; follows the company control. Stage 5 brick 3: each
// invoice lists its WHT ("WHT ₦… · Awaited", Add certificate) and credit notes (PDF, Withdraw), and
// New credit note opens the credit note sheet.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatRateDate, type InvoiceRow } from '@vento/shared'
import { FilePlus2, FileText, Printer, SquareArrowOutUpRight } from 'lucide-react'
import { useState } from 'react'
import { TD, TH } from '@/components/settings/table-styles'
import { useProperty } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { CreditNoteSheet } from './credit-note-sheet'
import { invoiceBadge, naira } from './format'
import { InvoiceExtras } from './invoice-extras'
import { PRINT_OFFLINE, usePrintInvoice } from './print'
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

export function InvoicesTable(props: Props) {
  const { accountId, propertyId, entityId, page, online } = props
  const { properties } = useProperty()
  const list = useQuery({
    ...orpc.corporate.invoices.queryOptions({
      input: { accountId, propertyId, entityId, page, pageSize: PAGE_SIZE },
    }),
    placeholderData: (previous) => previous,
  })
  const { print, printing } = usePrintInvoice()
  const hotelOf = (name: string | null) => properties.find((p) => p.name === name)?.id
  const [crediting, setCrediting] = useState<InvoiceRow>()
  return (
    <Card className="overflow-hidden">
      <div className="flex items-baseline justify-between gap-2 border-b border-border px-5 py-3">
        <h2 className="text-[15px] font-semibold">Invoices</h2>
        {list.data ? <span className="num text-sm text-text-3">{list.data.total}</span> : null}
      </div>
      {list.isPending ? (
        <ListSkeleton bare />
      ) : !list.data ? (
        <LoadProblem
          error={list.error}
          fallback="Invoices didn't load. Nothing changed. Try again."
          onRetry={() => list.refetch()}
          retrying={list.isFetching}
        />
      ) : list.data.items.length === 0 ? (
        <p className="flex items-center gap-3 px-5 py-6 text-text-2">
          <FileText className="size-5 flex-none text-text-3" aria-hidden="true" />
          No invoices yet. An invoice is issued when a guest's company folio is settled to{' '}
          {props.accountName}.
        </p>
      ) : (
        <>
          <ScrollRegion label="Invoices" className="md:overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-left max-md:block">
              <thead className="max-md:sr-only">
                <tr>
                  <th scope="col" className={cn(TH, 'pl-5')}>
                    Number
                  </th>
                  <th scope="col" className={TH}>
                    Issued
                  </th>
                  <th scope="col" className={cn(TH, 'max-lg:hidden')}>
                    Due
                  </th>
                  <th scope="col" className={TH}>
                    Guest and stay
                  </th>
                  <th scope="col" className={cn(TH, 'max-2xl:hidden')}>
                    Hotel
                  </th>
                  <th scope="col" className={cn(TH, 'text-right')}>
                    Amount
                  </th>
                  <th scope="col" className={cn(TH, 'text-right')}>
                    Open
                  </th>
                  <th scope="col" className={TH}>
                    Status
                  </th>
                  <th scope="col" className={cn(TH, 'pr-5')}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="max-md:block max-md:divide-y max-md:divide-border">
                {list.data.items.map((invoice) => (
                  <InvoiceLine
                    key={invoice.id}
                    invoice={invoice}
                    online={online}
                    printing={printing === invoice.id}
                    hotelId={hotelOf(invoice.hotelName)}
                    onPrint={() => print(invoice.id)}
                    onCreditNote={() => setCrediting(invoice)}
                  />
                ))}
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
      {crediting ? (
        <CreditNoteSheet
          invoice={crediting}
          accountName={props.accountName}
          onClose={() => setCrediting(undefined)}
        />
      ) : null}
    </Card>
  )
}

function InvoiceLine({
  invoice,
  online,
  printing,
  hotelId,
  onPrint,
  onCreditNote,
}: {
  invoice: InvoiceRow
  online: boolean
  printing: boolean
  hotelId: string | undefined
  onPrint: () => void
  onCreditNote: () => void
}) {
  const badge = invoiceBadge(invoice)
  const voided = invoice.status === 'void'
  // An opening balance brought in before every one named a hotel: the company's, in All hotels only.
  const hotelLabel = invoice.hotelName ?? (invoice.kind === 'opening' ? 'No hotel (company)' : null)
  return (
    <tr className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 md:[&>td]:border-b md:[&>td]:border-border md:last:[&>td]:border-0">
      <td className={cn(TD, 'num pl-5 font-medium whitespace-nowrap', voided && 'line-through')}>
        {invoice.number}
      </td>
      <td className={cn(TD, 'num whitespace-nowrap text-text-2 max-md:text-sm')}>
        {formatRateDate(invoice.issueDate)}
      </td>
      <td className={cn(TD, 'num whitespace-nowrap text-text-2 max-lg:hidden')}>
        {formatRateDate(invoice.dueDate)}
      </td>
      <td className={cn(TD, 'max-md:basis-full')}>
        <span className="block break-words">{invoice.detail}</span>
        {hotelLabel ? (
          <span className="block text-sm text-text-3 2xl:hidden">{hotelLabel}</span>
        ) : null}
        {invoice.lpoNumber ? (
          <span className="num block text-sm text-text-3">LPO {invoice.lpoNumber}</span>
        ) : null}
        <InvoiceExtras invoice={invoice} online={online} />
      </td>
      <td className={cn(TD, 'text-text-2 max-2xl:hidden')}>{hotelLabel ?? '—'}</td>
      <td className={cn(TD, 'num text-right whitespace-nowrap')}>{naira(invoice.amount)}</td>
      <td className={cn(TD, 'num text-right font-medium whitespace-nowrap')}>
        <span className="text-sm font-normal text-text-3 md:hidden">Open </span>
        {naira(invoice.open)}
      </td>
      <td className={cn(TD, 'whitespace-nowrap')}>
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
      </td>
      <td className={cn(TD, 'pr-5 max-md:ml-auto')}>
        <span className="flex justify-end gap-1">
          {invoice.canPrint ? (
            <Button
              size="sm"
              variant="ghost"
              className="max-lg:h-11"
              disabled={!online}
              loading={printing}
              title={online ? undefined : PRINT_OFFLINE}
              aria-label={`Print invoice ${invoice.number}`}
              onClick={onPrint}
            >
              <Printer className="size-4" aria-hidden="true" />
              <span className="max-2xl:sr-only">Print invoice</span>
            </Button>
          ) : null}
          {invoice.canCreditNote ? (
            <Button
              size="sm"
              variant="ghost"
              className="max-lg:h-11"
              disabled={!online}
              title={online ? undefined : PRINT_OFFLINE}
              aria-label={`New credit note on ${invoice.number}`}
              onClick={onCreditNote}
            >
              <FilePlus2 className="size-4" aria-hidden="true" />
              <span className="max-2xl:sr-only">New credit note</span>
            </Button>
          ) : null}
          {invoice.stayId ? (
            <Link
              to="/folio/$stayId"
              params={{ stayId: invoice.stayId }}
              search={hotelId ? { hotel: hotelId, letter: 'B' } : { letter: 'B' }}
              aria-label={`Open folio for ${invoice.number}`}
              title="Open folio"
              className="inline-flex h-7 items-center gap-1.5 rounded-sm px-2.5 text-sm font-medium text-text-2 hover:bg-surface-3 max-lg:h-11"
            >
              <SquareArrowOutUpRight className="size-4" aria-hidden="true" />
              <span className="max-2xl:sr-only">Open folio</span>
            </Link>
          ) : null}
        </span>
      </td>
    </tr>
  )
}
