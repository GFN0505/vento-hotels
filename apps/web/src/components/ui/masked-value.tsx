// Personal data shown masked with a Show button (fix brief D45, D54; NDPA 2023). The server sends
// only the masked value; Show asks it for the whole one, a call it checks and audits, and the page
// keeps it in memory until it is left. Without the permission there is no button.
import { Eye } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

export const SHOW_OFFLINE = "You're offline. Showing it needs a connection."

// One Show call shared by the values it reveals (a guest's phone and email come together). The
// whole value lives in this component's state only, never in the query or mutation cache, so it
// goes when the page is left. `version` is the record's: a shown value is dropped once the record
// changes (a new account).
export function useReveal<T>(show: () => Promise<T>, version: unknown = null) {
  const [shown, setShown] = useState<{ value: T; version: unknown }>()
  const [pending, setPending] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const value = shown && shown.version === version ? shown.value : undefined
  const run = async () => {
    setPending(true)
    try {
      const answer = await show()
      if (alive.current) setShown({ value: answer, version })
    } catch (error) {
      toast.error(problemMessage(error))
    } finally {
      if (alive.current) setPending(false)
    }
  }
  return { value, pending, show: () => void run() }
}

export function MaskedValue({
  masked,
  shown,
  canShow,
  pending,
  onShow,
  label,
}: {
  masked: string
  // The whole value once Show answered.
  shown?: string | undefined
  canShow: boolean
  pending: boolean
  onShow: () => void
  // For screen readers: "Show phone", "Show account number".
  label: string
}) {
  const online = useOnline()
  if (shown !== undefined) return <span className="num">{shown}</span>
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-1.5 gap-y-1">
      <span className="num">{masked}</span>
      {canShow ? (
        <Button
          variant="ghost"
          size="sm"
          className="max-lg:h-11"
          aria-label={label}
          disabled={!online}
          title={online ? undefined : SHOW_OFFLINE}
          loading={pending}
          onClick={onShow}
        >
          {pending ? null : <Eye className="size-4" aria-hidden="true" />}
          Show
        </Button>
      ) : null}
    </span>
  )
}
