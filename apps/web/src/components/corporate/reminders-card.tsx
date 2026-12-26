// Statements and reminders on the account page (spec: "Switches", "Send now", "Log"; #43's message
// log pattern): the account's Send reminders and Send now for finance and the owner, then every
// email sent, newest first: when, what, to whom, who sent it (or Automatic) and Delivered or Failed
// with Resend's reason. Behind the finance switch; city ledger readers only.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type AccountDetail,
  type CityLedgerMessageRow,
  type CityLedgerMessageStatus,
  MESSAGE_STATUS_WORDS,
  NO_BILLING_EMAIL,
  REMINDERS_HINT,
} from '@vento/shared'
import { Mail, Send } from 'lucide-react'
import { toast } from 'sonner'
import { TD, TH } from '@/components/settings/table-styles'
import { PageLink } from '@/components/shell/page-link'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { StatusBadge } from '@/components/ui/status-badge'
import { Switch } from '@/components/ui/switch'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { NEEDS_CONNECTION } from './search'
import { ListSkeleton, LoadProblem } from './states'

const PAGE_SIZE = 10

const TONES: Record<CityLedgerMessageStatus, 'slate' | 'blue' | 'emerald' | 'rose'> = {
  queued: 'slate',
  sent: 'blue',
  delivered: 'emerald',
  failed: 'rose',
}

// "1 Dec 2026, 08:02" in the hotels' time zone.
const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Africa/Lagos',
  }).format(new Date(iso))

type Props = {
  account: AccountDetail
  page: number
  online: boolean
  onPage: (page: number) => void
  onSendNow: () => void
}

export function RemindersCard({ account, page, online, onPage, onSendNow }: Props) {
  const client = useQueryClient()
  const list = useQuery({
    ...orpc.cityLedger.messages.queryOptions({
      input: { accountId: account.id, page, pageSize: PAGE_SIZE },
    }),
    placeholderData: (previous) => previous,
  })
  const toggle = useMutation({
    mutationFn: (on: boolean) => api.cityLedger.setAccountReminders({ accountId: account.id, on }),
    onSuccess: ({ on }) => {
      toast.success(on ? 'Reminders on' : 'Reminders off')
      void client.invalidateQueries({ queryKey: orpc.corporate.key() })
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const companiesOff = account.companies.filter((c) => !c.remindersOn).map((c) => c.name)
  const canSend =
    account.can.remind && Boolean(account.billingEmail) && account.companies.length > 0
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3">
        <h2 className="text-[15px] font-semibold">Statements and reminders</h2>
        {canSend ? (
          <Button
            size="sm"
            className="max-lg:h-11"
            disabled={!online}
            title={online ? undefined : NEEDS_CONNECTION}
            onClick={onSendNow}
          >
            <Send className="size-4" aria-hidden="true" />
            Send now
          </Button>
        ) : null}
      </div>
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4">
        {!account.billingEmail ? (
          <p
            role="status"
            className="flex items-center gap-2 rounded-sm bg-am-bg px-3 py-2 text-am"
          >
            <Mail className="size-4 flex-none" aria-hidden="true" />
            {NO_BILLING_EMAIL}
          </p>
        ) : null}
        {account.can.remind ? (
          <Switch
            label="Send reminders"
            hint={REMINDERS_HINT}
            checked={
              toggle.isPending ? (toggle.variables ?? account.remindersOn) : account.remindersOn
            }
            disabled={!online}
            busy={toggle.isPending}
            onChange={(on) => toggle.mutate(on)}
          />
        ) : (
          <p className="text-sm text-text-3">
            {account.remindersOn ? 'Reminders are on. ' : 'Reminders are off. '}
            {REMINDERS_HINT}
          </p>
        )}
        {account.remindersOn && companiesOff.length > 0 ? (
          <p className="text-sm text-text-2">
            Nothing goes automatically from {companiesOff.join(' or ')} until finance turns its Send
            reminders on in <PageLink page="companies" />.
          </p>
        ) : null}
      </div>
      {list.isPending ? (
        <ListSkeleton bare />
      ) : !list.data ? (
        <LoadProblem
          error={list.error}
          fallback="Statements and reminders didn't load. Nothing changed. Try again."
          onRetry={() => list.refetch()}
          retrying={list.isFetching}
        />
      ) : list.data.items.length === 0 ? (
        <p className="px-5 py-6 text-text-2">Nothing sent yet.</p>
      ) : (
        <>
          <ScrollRegion label="Statements and reminders sent" className="md:overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-left max-md:block">
              <thead className="max-md:sr-only">
                <tr>
                  <th scope="col" className={cn(TH, 'pl-5')}>
                    When
                  </th>
                  <th scope="col" className={TH}>
                    What
                  </th>
                  <th scope="col" className={cn(TH, 'max-lg:hidden')}>
                    To
                  </th>
                  <th scope="col" className={cn(TH, 'max-lg:hidden')}>
                    Sent by
                  </th>
                  <th scope="col" className={cn(TH, 'pr-5')}>
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="max-md:block max-md:divide-y max-md:divide-border">
                {list.data.items.map((row) => (
                  <LogRow key={row.id} row={row} several={account.companies.length > 1} />
                ))}
              </tbody>
            </table>
          </ScrollRegion>
          <div className="border-t border-border px-5 py-2 empty:hidden">
            <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={onPage} />
          </div>
        </>
      )}
    </Card>
  )
}

function LogRow({ row, several }: { row: CityLedgerMessageRow; several: boolean }) {
  return (
    <tr className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 md:[&>td]:border-b md:[&>td]:border-border md:last:[&>td]:border-0">
      <td className={cn(TD, 'num pl-5 whitespace-nowrap text-text-2')}>
        {when(row.sentAt ?? row.queuedAt)}
      </td>
      <td className={cn(TD, 'max-md:basis-full')}>
        <span className="block font-medium">{row.title}</span>
        {several ? <span className="block text-sm text-text-3">{row.entityName}</span> : null}
        <span className="block text-sm break-all text-text-3 lg:hidden">
          {row.to} · {row.sentBy ?? 'Automatic'}
        </span>
      </td>
      <td className={cn(TD, 'break-all text-text-2 max-lg:hidden')}>{row.to}</td>
      <td className={cn(TD, 'text-text-2 max-lg:hidden')}>{row.sentBy ?? 'Automatic'}</td>
      <td className={cn(TD, 'pr-5')}>
        <StatusBadge tone={TONES[row.status]}>{MESSAGE_STATUS_WORDS[row.status]}</StatusBadge>
        {row.status === 'failed' && row.reason ? (
          <span className="mt-1 block text-sm text-text-2">{row.reason}</span>
        ) : null}
      </td>
    </tr>
  )
}
