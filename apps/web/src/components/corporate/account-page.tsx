// One corporate account (design #10; spec "Account page"): follows the hotel switch. The header and
// figures, the company control when the account deals with several companies in view, Negotiated
// rates, Ageing and Contact, then Invoices and Payments received for city ledger readers. On wide
// screens the account list sits beside it, as in the design. Sheets open from the URL.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Card } from '@/components/ui/card'
import { Segmented } from '@/components/ui/segmented'
import { orpc } from '@/lib/api'
import { useMe } from '@/lib/me'
import { keepWithinHotel, scopePropertyId } from '@/lib/scope'
import { useOnline } from '@/offline/connection'
import { AccountHeader } from './account-header'
import { AccountsRail } from './accounts-rail'
import { AgeingCard, ContactCard } from './ageing-card'
import { CorporateOffline, clock } from './corporate-offline'
import { InvoicesTable } from './invoices-table'
import { NegotiatedRates } from './negotiated-rates'
import { CORPORATE_READ } from './permissions'
import { ReceiptsTable } from './receipts-table'
import { RemindersCard } from './reminders-card'
import type { AccountSearch, OnSearch } from './search'
import { AccountSkeleton, LoadProblem } from './states'

const AccountSheet = lazy(() =>
  import('./account-sheet').then((m) => ({ default: m.AccountSheet })),
)
const CreditTermsSheet = lazy(() =>
  import('./credit-terms-sheet').then((m) => ({ default: m.CreditTermsSheet })),
)
const AddRateDialog = lazy(() =>
  import('./add-rate-dialog').then((m) => ({ default: m.AddRateDialog })),
)
const StatementSheet = lazy(() =>
  import('./statement-sheet').then((m) => ({ default: m.StatementSheet })),
)
const ReceiveSheet = lazy(() =>
  import('./receive-sheet').then((m) => ({ default: m.ReceiveSheet })),
)
const SendNowDialog = lazy(() =>
  import('./send-now-dialog').then((m) => ({ default: m.SendNowDialog })),
)
const BookingSheet = lazy(() =>
  import('@/components/reservations/new/booking-sheet').then((m) => ({ default: m.BookingSheet })),
)

type Props = { accountId: string; search: AccountSearch; onSearch: OnSearch<AccountSearch> }

export function AccountPage({ accountId, search, onSearch }: Props) {
  const me = useMe()
  const online = useOnline()
  const { scope } = useProperty()
  const propertyId = scopePropertyId(scope)
  const canRead = CORPORATE_READ.some((permission) => me.can(permission))
  const query = useQuery({
    ...orpc.corporate.get.queryOptions({
      input: { accountId, propertyId, entityId: search.company },
    }),
    enabled: canRead && scope !== undefined,
    // The company control and paging keep the account on screen; another hotel's figures never stay.
    placeholderData: (previous, previousQuery) =>
      previous?.id === accountId ? keepWithinHotel(propertyId)(previous, previousQuery) : undefined,
  })
  const account = query.data
  useScopedTitle(account ? `${account.name} · Corporate accounts` : 'Corporate account')

  if (me.isPending) return <AccountSkeleton />
  if (!canRead) {
    return (
      <NoAccess
        what="corporate accounts"
        ask="Only front desk, sales and managers can see corporate accounts."
      />
    )
  }
  const close = () => onSearch({ sheet: undefined })
  const open = (sheet: NonNullable<AccountSearch['sheet']>) => onSearch({ sheet }, { push: true })
  const companies = account?.companies ?? []
  const company = companies.find((c) => c.entityId === search.company)

  const body = query.isPending ? (
    <AccountSkeleton />
  ) : !account ? (
    <Card>
      <LoadProblem
        error={query.error}
        fallback="This account didn't load. Nothing changed. Try again."
        onRetry={() => query.refetch()}
        retrying={query.isFetching}
      />
    </Card>
  ) : (
    <div className="flex min-w-0 flex-col gap-4">
      <AccountHeader
        account={account}
        online={online}
        asOf={online ? undefined : clock(query.dataUpdatedAt)}
        onOpen={open}
      />
      {companies.length > 1 ? (
        <Segmented
          label="Company"
          hideLabel
          value={company?.entityId ?? 'all'}
          options={[
            { value: 'all', label: 'All companies' },
            ...companies.map((c) => ({ value: c.entityId, label: c.name })),
          ]}
          onChange={(value) =>
            onSearch({
              company: value === 'all' ? undefined : value,
              ipage: undefined,
              rpage: undefined,
            })
          }
        />
      ) : null}
      <NegotiatedRates account={account} online={online} onAdd={() => open('rate')} />
      <div className="grid gap-4 lg:grid-cols-2">
        {account.figures ? (
          <AgeingCard
            ageing={account.figures.ageing}
            asOf={account.asOf}
            onStatement={online && account.can.seeFigures ? () => open('statement') : undefined}
          />
        ) : null}
        <ContactCard account={account} />
      </div>
      {account.can.seeFigures ? (
        <>
          <InvoicesTable
            accountId={account.id}
            accountName={account.name}
            propertyId={propertyId}
            entityId={search.company}
            page={search.ipage ?? 1}
            online={online}
            onPage={(ipage) => onSearch({ ipage })}
          />
          <ReceiptsTable
            accountId={account.id}
            accountName={account.name}
            propertyId={propertyId}
            entityId={search.company}
            page={search.rpage ?? 1}
            online={online}
            onPage={(rpage) => onSearch({ rpage })}
          />
          {me.has('finance') ? (
            <RemindersCard
              account={account}
              page={search.mpage ?? 1}
              online={online}
              onPage={(mpage) => onSearch({ mpage })}
              onSendNow={() => open('send')}
            />
          ) : null}
        </>
      ) : null}
    </div>
  )

  return (
    <div className="flex flex-col gap-4">
      <CorporateOffline savedAt={query.dataUpdatedAt} />
      <nav aria-label="Breadcrumb" className="text-sm text-text-3">
        <Link to="/corporate" className="hover:text-text">
          Corporate accounts
        </Link>{' '}
        › <span className="text-text-2">{account?.name ?? '…'}</span>
      </nav>
      <div className="grid items-start gap-4 2xl:grid-cols-[280px_minmax(0,1fr)]">
        <AccountsRail propertyId={propertyId} current={accountId} />
        {body}
      </div>
      {account ? (
        <Suspense fallback={null}>
          {search.sheet === 'edit' && account.can.edit ? (
            <AccountSheet account={account} onClose={close} />
          ) : null}
          {search.sheet === 'credit' && account.can.credit ? (
            <CreditTermsSheet account={account} onClose={close} />
          ) : null}
          {search.sheet === 'rate' && account.can.addRate ? (
            <AddRateDialog account={account} onClose={close} />
          ) : null}
          {search.sheet === 'statement' && account.can.seeFigures ? (
            <StatementSheet account={account} entityId={search.company} onClose={close} />
          ) : null}
          {search.sheet === 'send' && account.can.remind && account.billingEmail ? (
            <SendNowDialog account={account} entityId={search.company} onClose={close} />
          ) : null}
          {search.sheet === 'receive' && account.can.receive ? (
            <ReceiveSheet from={{ account }} propertyId={propertyId} onClose={close} />
          ) : null}
          {search.sheet === 'book' && account.can.book ? (
            <BookingSheet
              account={{
                id: account.id,
                number: account.number,
                name: account.name,
                paysFor: account.paysFor,
                billable: account.credit.status !== 'rates_only' && account.paysFor !== 'nothing',
                creditStatus: account.credit.status,
                ratePlanIds: [],
              }}
              onClose={close}
            />
          ) : null}
        </Suspense>
      ) : null}
    </div>
  )
}
