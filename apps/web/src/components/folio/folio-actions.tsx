import type { FolioPage as FolioData, PostingView } from '@vento/shared'
import { History, LogOut, Plus, Printer, Undo2, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { printFolio } from './folio-print'
import { CHECK_OUT_OFFLINE, type Open, POST_OFFLINE, PRINT_OFFLINE } from './folio-types'

export function Actions({
  data,
  online,
  postBlocked,
  credit,
  picked,
  onOpen,
}: {
  data: FolioData
  online: boolean
  postBlocked: string | null
  credit: string | null
  picked: PostingView[]
  onOpen: (open: Open) => void
}) {
  const folio = data.folios.find((f) => f.letter === data.letter)
  return (
    <div className="flex flex-wrap items-center gap-2">
      {picked.length ? (
        <Button
          className="max-lg:h-11"
          disabled={!online}
          onClick={() => onOpen({ kind: 'move', postings: picked })}
        >
          Move charges · {picked.length}
        </Button>
      ) : null}
      {data.can.auditTrail && folio?.id ? (
        <Button className="max-lg:h-11" onClick={() => onOpen({ kind: 'audit' })}>
          <History className="size-4" aria-hidden="true" />
          Audit trail
        </Button>
      ) : null}
      {folio?.id ? (
        <Button
          className="max-lg:h-11"
          disabled={!online}
          title={online ? undefined : PRINT_OFFLINE}
          onClick={() =>
            void api.folios
              .print({ stayId: data.stay.id, letter: data.letter })
              .then(printFolio)
              .catch((error: unknown) => toast.error(problemMessage(error)))
          }
        >
          <Printer className="size-4" aria-hidden="true" />
          Print folio
        </Button>
      ) : null}
      {credit && data.can.refund ? (
        <Button
          className="max-lg:h-11"
          disabled={!online}
          title={online ? undefined : 'Refunds need a connection.'}
          onClick={() => onOpen({ kind: 'refund' })}
        >
          Refund
        </Button>
      ) : null}
      {data.can.post ? (
        <Button
          className="max-lg:h-11"
          disabled={Boolean(postBlocked)}
          title={postBlocked ?? undefined}
          aria-keyshortcuts="P"
          onClick={() => onOpen({ kind: 'post' })}
        >
          <Plus className="size-4" aria-hidden="true" />
          Post charge
        </Button>
      ) : null}
      {data.can.take ? (
        <Button
          variant={data.can.checkOut ? 'default' : 'primary'}
          className="max-lg:h-11"
          aria-keyshortcuts="T"
          onClick={() => onOpen({ kind: 'take' })}
        >
          <Wallet className="size-4" aria-hidden="true" />
          Take payment
        </Button>
      ) : null}
      {data.can.checkOut ? (
        <Button
          variant="primary"
          className="max-lg:h-11"
          disabled={!online}
          title={online ? undefined : CHECK_OUT_OFFLINE}
          aria-keyshortcuts="O"
          onClick={() => onOpen({ kind: 'check_out' })}
        >
          <LogOut className="size-4" aria-hidden="true" />
          Check out
        </Button>
      ) : null}
      {data.can.reverseCheckOut && data.stay.status === 'checked_out' ? (
        <Button
          variant="danger"
          className="max-lg:h-11"
          disabled={!online}
          title={online ? undefined : 'Reversing needs a connection.'}
          onClick={() => onOpen({ kind: 'reverse' })}
        >
          <Undo2 className="size-4" aria-hidden="true" />
          Reverse check-out
        </Button>
      ) : null}
      {postBlocked && postBlocked !== POST_OFFLINE ? (
        <span className="text-sm text-text-3">{postBlocked}</span>
      ) : null}
      {!online ? <span className="text-sm text-text-3">{POST_OFFLINE}</span> : null}
    </div>
  )
}
