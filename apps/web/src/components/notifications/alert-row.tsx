// One alert, as the bell and #29 show it: a dot in the alert's colour, the title, one detail line,
// the link to the record and the time. Unread rows are tinted. Opening the link marks it read.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { NotificationView } from '@vento/shared'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { dotFor, whenLine, wordsFor } from './format'

export function useMarkRead() {
  const client = useQueryClient()
  return useMutation({
    ...orpc.notifications.markRead.mutationOptions(),
    onSettled: () => void client.invalidateQueries({ queryKey: orpc.notifications.key() }),
  })
}

export function AlertRow({
  view,
  showHotel,
  onOpen,
}: {
  view: NotificationView
  // Under All hotels, which hotel it's from (the detail line already names it for night audit).
  showHotel?: boolean
  onOpen?: () => void
}) {
  const markRead = useMarkRead()
  const words = wordsFor(view.subject, view.hotelName)
  const unread = view.readAt === null
  const search = {
    ...('search' in words.link ? words.link.search : {}),
    hotel: view.propertyId,
  }
  return (
    <li
      className={cn(
        'flex items-start gap-2.5 border-b border-border px-4 py-3 last:border-0',
        unread && 'bg-pri-soft',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'mt-1.5 size-2 flex-none rounded-full',
          unread ? dotFor(view.subject) : 'bg-sl-dot',
        )}
      />
      <div className="flex min-w-0 grow flex-col gap-0.5">
        <span className={cn('break-words', unread ? 'font-medium' : 'text-text-2')}>
          {unread ? <span className="sr-only">Unread: </span> : null}
          {words.title}
        </span>
        <span className="text-sm break-words text-text-2">
          {words.detail}
          {showHotel && !words.detail.includes(view.hotelName) ? ` · ${view.hotelName}` : ''}
        </span>
        <Link
          to={words.link.to}
          search={search as never}
          onClick={() => {
            if (unread) markRead.mutate({ id: view.id })
            onOpen?.()
          }}
          className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
        >
          {words.link.label}
        </Link>
      </div>
      <span className="num text-sm whitespace-nowrap text-text-2">{whenLine(view.createdAt)}</span>
    </li>
  )
}
