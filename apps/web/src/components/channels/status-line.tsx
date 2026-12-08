// The Rate calendar's channel status line (spec flow 3): up to date (and since when), sending, or
// failing in red with when it retries and Open sync log. Not connected shows only to who can
// connect. Asks again every 30 seconds while the calendar is open.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CircleAlert, CircleCheck, LoaderCircle, Radio } from 'lucide-react'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { OFFLINE_STATUS, statusWords } from './format'

const ICONS = { ok: CircleCheck, busy: LoaderCircle, bad: CircleAlert, quiet: Radio } as const

export function ChannelStatusLine({ propertyId }: { propertyId: string }) {
  const me = useMe()
  const online = useOnline()
  const on = me.has('booking_engine')
  const status = useQuery({
    ...orpc.channels.status.queryOptions({ input: { propertyId } }),
    enabled: on && online,
    refetchInterval: 30_000,
  })
  if (!on) return null
  if (!online) {
    return status.data && status.data.state !== 'off' ? (
      <p role="status" className="text-sm text-text-3">
        {OFFLINE_STATUS}
      </p>
    ) : null
  }
  const words = status.data ? statusWords(status.data) : null
  if (!words) return null
  const Icon = ICONS[words.tone]
  return (
    <p
      role="status"
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1 text-sm',
        words.tone === 'bad' ? 'font-medium text-ro' : 'text-text-2',
      )}
    >
      <Icon
        className={cn(
          'size-4 flex-none',
          words.tone === 'ok' && 'text-em',
          words.tone === 'busy' && 'animate-spin motion-reduce:animate-none',
        )}
        aria-hidden="true"
      />
      <span className="num">{words.text}</span>
      {words.link === 'log' ? (
        <Link
          to="/rates/channels"
          search={{ tab: 'log' }}
          className="inline-flex min-h-11 items-center font-medium text-pri-ink underline underline-offset-2 lg:min-h-0"
        >
          Open sync log
        </Link>
      ) : words.link === 'setup' && status.data?.canEdit ? (
        <Link
          to="/rates/channels"
          className="inline-flex min-h-11 items-center font-medium text-pri-ink underline underline-offset-2 lg:min-h-0"
        >
          {status.data.state === 'not_connected' ? 'Connect' : 'Map channels'}
        </Link>
      ) : null}
    </p>
  )
}
