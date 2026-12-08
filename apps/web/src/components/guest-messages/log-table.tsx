// The message rows (design Messages, MsgLog, MsgLogM): time, guest with the masked recipient and
// booking, message, channel, status with its reason, and Send again on a failed one. Below md each
// row is a card. The reservation detail uses the compact list.
import { Link } from '@tanstack/react-router'
import {
  GUEST_MESSAGE_CHANNEL_LABELS,
  GUEST_MESSAGE_KIND_LABELS,
  GUEST_MESSAGE_STATUS_LABELS,
  type GuestMessageRow,
  guestMessageTone,
} from '@vento/shared'
import { instantLabel } from '@/components/reservations/format'
import { TD, TH } from '@/components/settings/table-styles'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'

type Props = {
  rows: readonly GuestMessageRow[]
  timeZone: string
  dimmed: boolean
  canResend: boolean
  resending: string | undefined
  onResend: (row: GuestMessageRow) => void
}

export function channelLabel(row: GuestMessageRow): string {
  return row.channel ? GUEST_MESSAGE_CHANNEL_LABELS[row.channel] : '—'
}

export function MessageStatus({ row }: { row: GuestMessageRow }) {
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <StatusBadge tone={guestMessageTone(row.status)}>
        {GUEST_MESSAGE_STATUS_LABELS[row.status]}
      </StatusBadge>
      {row.reason ? <span className="text-sm text-text-2">{row.reason}</span> : null}
    </span>
  )
}

export function LogTable({ rows, timeZone, dimmed, canResend, resending, onResend }: Props) {
  return (
    <table
      className={cn(
        'w-full border-separate border-spacing-0 text-left transition-opacity max-md:block',
        dimmed && 'opacity-60',
      )}
    >
      <thead className="max-md:sr-only">
        <tr>
          <th scope="col" className={cn(TH, 'pl-5')}>
            Sent
          </th>
          <th scope="col" className={TH}>
            To
          </th>
          <th scope="col" className={TH}>
            Message
          </th>
          <th scope="col" className={TH}>
            Channel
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
        {rows.map((row) => (
          <tr
            key={row.id}
            className="max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3.5"
          >
            <td
              className={cn(
                TD,
                'num border-b border-border pl-5 whitespace-nowrap text-text-2 max-md:order-2 max-md:border-0 max-md:text-right max-md:text-sm',
              )}
            >
              {instantLabel(row.at, timeZone)}
            </td>
            <td className={cn(TD, 'border-b border-border max-md:order-1 max-md:border-0')}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{row.guestName}</span>
                <span className="num truncate text-sm text-text-2">
                  {row.recipient ? `${row.recipient} · ` : ''}
                  <Link
                    to="/reservations/$reservationId"
                    params={{ reservationId: row.reservationId }}
                    className="text-pri-ink underline underline-offset-2"
                  >
                    {row.reservationNumber}
                  </Link>
                </span>
              </span>
            </td>
            <td className={cn(TD, 'border-b border-border max-md:order-3 max-md:border-0')}>
              {GUEST_MESSAGE_KIND_LABELS[row.kind]}
              <span className="md:hidden"> · {channelLabel(row)}</span>
            </td>
            <td className={cn(TD, 'border-b border-border text-text-2 max-md:hidden')}>
              {channelLabel(row)}
            </td>
            <td
              className={cn(
                TD,
                'border-b border-border max-md:order-4 max-md:col-span-2 max-md:border-0',
              )}
            >
              <MessageStatus row={row} />
            </td>
            <td
              className={cn(
                TD,
                'border-b border-border pr-5 text-right max-md:order-5 max-md:col-span-2 max-md:border-0 max-md:text-left',
              )}
            >
              {row.canResend && canResend ? (
                <Button
                  size="sm"
                  className="max-lg:h-11"
                  loading={resending === row.id}
                  onClick={() => onResend(row)}
                >
                  Send again
                </Button>
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
