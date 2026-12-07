// Outlets and tables › Menu on guests' phones (brick 2b, spec: docs/specs/stage-3-qr-menu.md): each
// outlet's switch, its link (Copy link, Open) and New link, and Print QR for the table cards. Off
// until the F&B manager turns it on; every change needs a connection and is audited on the server.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { guestMenuPath, type Outlet, type PosSetup } from '@vento/shared'
import { Copy, ExternalLink, Printer, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { AvailableSwitch } from './parts'

type Lock = { disabled: boolean; title: string | undefined }

// The address printed on QR cards: the hotel group's public address when the build sets one
// (VITE_PUBLIC_ORIGIN, e.g. https://app.vento.ng), so cards printed from a laptop on a local or
// staging address still work for guests; otherwise the address this page was opened on.
const PUBLIC_ORIGIN = (import.meta.env.VITE_PUBLIC_ORIGIN as string | undefined)?.replace(
  /\/+$/,
  '',
)
export const guestMenuOrigin = () => PUBLIC_ORIGIN || window.location.origin
export const guestMenuUrl = (slug: string) => `${guestMenuOrigin()}${guestMenuPath(slug)}`

export function GuestMenuCard({
  setup,
  canEdit,
  lock,
}: {
  setup: PosSetup
  canEdit: boolean
  lock: Lock
}) {
  const [renewing, setRenewing] = useState<Outlet>()
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5">
        <span className="flex min-w-0 grow flex-col">
          <h2 className="font-semibold">Menu on guests' phones</h2>
          <span className="text-sm text-text-2">
            Guests scan a QR card on the table to see the menu: prices as charged, sold-out dishes
            hidden, no sign-in.
          </span>
        </span>
      </div>
      <ul className="flex flex-col divide-y divide-border">
        {setup.outlets.map((outlet) => (
          <GuestMenuRow
            key={outlet.id}
            propertyId={setup.hotel.id}
            outlet={outlet}
            canEdit={canEdit}
            lock={lock}
            onRenew={() => setRenewing(outlet)}
          />
        ))}
      </ul>
      {renewing ? (
        <NewLinkDialog
          propertyId={setup.hotel.id}
          outlet={renewing}
          onClose={() => setRenewing(undefined)}
        />
      ) : null}
    </Card>
  )
}

function GuestMenuRow({
  propertyId,
  outlet,
  canEdit,
  lock,
  onRenew,
}: {
  propertyId: string
  outlet: Outlet
  canEdit: boolean
  lock: Lock
  onRenew: () => void
}) {
  const queryClient = useQueryClient()
  const toggle = useMutation({
    mutationFn: (on: boolean) => api.pos.setGuestMenu({ propertyId, outletId: outlet.id, on }),
    onSuccess: (saved) => {
      toast.success(
        saved.guestMenu.on
          ? `${saved.name}'s menu is on guests' phones`
          : `${saved.name}'s menu is off guests' phones`,
      )
      void queryClient.invalidateQueries({ queryKey: orpc.pos.key() })
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const { on, slug } = outlet.guestMenu
  const shown = toggle.isPending ? Boolean(toggle.variables) : on
  const url = slug ? guestMenuUrl(slug) : undefined
  const copy = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      toast.success('Link copied')
    } catch {
      toast.error("Couldn't copy the link. Open the menu and copy its address instead.")
    }
  }
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 grow flex-col">
          <span className="font-medium">{outlet.name}</span>
          <span className="text-sm text-text-2">
            {shown
              ? outlet.pricesIncludeTaxes
                ? 'On. Guests see all-in prices.'
                : 'On. The menu says prices exclude service charge and taxes.'
              : "Off. Guests can't open this menu."}
          </span>
        </span>
        <AvailableSwitch
          checked={shown}
          label={`${outlet.name}: menu on guests' phones`}
          disabled={!canEdit || lock.disabled || toggle.isPending}
          onChange={(next) => toggle.mutate(next)}
        />
      </div>
      {on && url ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="num min-w-0 grow truncate text-sm text-text-3" title={url}>
            {url.replace(/^https?:\/\//, '')}
          </span>
          <Button className="max-lg:h-11" onClick={copy}>
            <Copy className="size-4" aria-hidden="true" />
            Copy link
            <span className="sr-only"> for {outlet.name}</span>
          </Button>
          <a
            href={url}
            target="_blank"
            rel="noopener"
            className={cn(buttonVariants(), 'max-lg:h-11')}
          >
            <ExternalLink className="size-4" aria-hidden="true" />
            Open
            <span className="sr-only"> {outlet.name}'s guest menu</span>
          </a>
          <Link
            to="/qr-cards"
            search={{ outlet: outlet.id }}
            className={cn(buttonVariants(), 'max-lg:h-11')}
          >
            <Printer className="size-4" aria-hidden="true" />
            Print QR
            <span className="sr-only"> for {outlet.name}</span>
          </Link>
          {canEdit ? (
            <Button className="max-lg:h-11" {...lock} onClick={onRenew}>
              <RefreshCw className="size-4" aria-hidden="true" />
              New link
              <span className="sr-only"> for {outlet.name}</span>
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

function NewLinkDialog({
  propertyId,
  outlet,
  onClose,
}: {
  propertyId: string
  outlet: Outlet
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const renew = useMutation({
    mutationFn: () => api.pos.newGuestMenuLink({ propertyId, outletId: outlet.id }),
    onSuccess: (saved) => {
      toast.success(`${saved.name} has a new link. Print new QR cards.`)
      void queryClient.invalidateQueries({ queryKey: orpc.pos.key() })
      onClose()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  return (
    <Dialog
      open
      onClose={onClose}
      title={`New link for ${outlet.name}?`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={renew.isPending} onClick={() => renew.mutate()}>
            New link
          </Button>
        </>
      }
    >
      <p className="text-text-2">
        The old link stops working within a minute, and so does every QR card printed with it. Print
        new cards straight after.
      </p>{' '}
    </Dialog>
  )
}
