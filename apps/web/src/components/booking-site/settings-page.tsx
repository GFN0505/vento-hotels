// Rates & channels › Booking site (Stage 4 brick 1, spec: docs/specs/stage-4-booking-site.md, flow
// 1): the hotel's own page where guests book direct and pay at the hotel. The switch, the link, the
// phone numbers and cancellation words, photos and a short text per room type, and which rate plans
// are on it. Revenue managers, GMs and owners (rates.edit), online only.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  type BookingSiteSettings,
  bookingSitePath,
  type Property,
  SITE_CANCELLATION_MAX,
  SITE_DESCRIPTION_MAX,
  saveBookingSiteInputSchema,
} from '@vento/shared'
import { Copy, ExternalLink } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/rates/confirm-dialog'
import { NEEDS_CONNECTION } from '@/components/rates/format'
import { RatesHotel } from '@/components/rates/rates-hotel'
import { RatesSkeleton } from '@/components/rates/skeletons'
import { RatesLoadError } from '@/components/rates/states'
import { PageNote } from '@/components/shell/page-link'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { RoomPhotos } from './room-photos'
import { SitePayment } from './site-payment'
import { SitePhoto } from './site-photo'
import { SitePlans } from './site-plans'
import { TextArea } from './text-area'

const TITLE = 'Booking site'
const DESCRIPTION = 'Your hotel’s own page where guests book direct.'

export function BookingSitePage() {
  const me = useMe()
  if (!me.isPending && !me.can('rates.edit')) {
    return <NoAccess what="the booking site" ask="Ask your GM if you need to change it." />
  }
  return (
    <RatesHotel title={TITLE} description={DESCRIPTION}>
      {(hotel) => <HotelSite hotel={hotel} />}
    </RatesHotel>
  )
}

function HotelSite({ hotel }: { hotel: Property }) {
  const site = useQuery(orpc.bookingSite.get.queryOptions({ input: { propertyId: hotel.id } }))
  if (site.isPending) return <RatesSkeleton title={TITLE} />
  if (site.isError) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title={TITLE} />
        <RatesLoadError onRetry={() => void site.refetch()} what="the booking site" />
      </div>
    )
  }
  return <SiteForm key={site.dataUpdatedAt} settings={site.data} />
}

// Prices on the site include taxes, so a hotel without them has nothing to show guests.
function TaxesFirst({ settings }: { settings: BookingSiteSettings }) {
  const me = useMe()
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-am-dot/30 bg-am-bg px-4 py-3 text-am"
    >
      <div id="site-taxes-first" className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">Set up taxes first</span>
        <span className="text-sm">
          The site shows prices with taxes, and {settings.hotelName} has none set up.{' '}
          {settings.on
            ? 'Until then, guests are asked to contact the hotel instead.'
            : "Once they're in, you can switch the site on."}
          {me.can('finance.setup') ? '' : ' Ask finance or the owner to set them up.'}
        </span>
      </div>
      {me.can('finance.setup') ? (
        <Link
          to="/settings/taxes"
          className="inline-flex h-11 items-center rounded-sm border border-border-strong bg-surface px-3 font-medium text-text hover:bg-surface-2 lg:h-10"
        >
          Set up taxes
        </Link>
      ) : null}
    </div>
  )
}

type Form = {
  on: boolean
  slug: string
  phone: string
  whatsapp: string
  cancellationText: string
  texts: Record<string, string>
}

const formOf = (s: BookingSiteSettings): Form => ({
  on: s.on,
  slug: s.slug,
  phone: s.phone ?? '',
  whatsapp: s.whatsapp ?? '',
  cancellationText: s.cancellationText,
  texts: Object.fromEntries(s.roomTypes.map((t) => [t.roomTypeId, t.description])),
})

function SiteForm({ settings }: { settings: BookingSiteSettings }) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => formOf(settings))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [confirmSlug, setConfirmSlug] = useState(false)
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }))
  const link = `${window.location.origin}${bookingSitePath(settings.slug)}`

  const save = useMutation(
    orpc.bookingSite.save.mutationOptions({
      onSuccess: (saved) => {
        setConfirmSlug(false)
        queryClient.setQueryData(
          orpc.bookingSite.get.queryKey({ input: { propertyId: saved.propertyId } }),
          saved,
        )
        toast.success(saved.on ? 'Booking site saved' : 'Booking site saved. It’s off.')
      },
      onError: (error) => {
        setConfirmSlug(false)
        if (errorCode(error) === 'SLUG_TAKEN') {
          setErrors({ slug: problemMessage(error) })
          return
        }
        toast.error(problemMessage(error))
      },
    }),
  )

  function input() {
    return {
      propertyId: settings.propertyId,
      on: form.on,
      slug: form.slug,
      cancellationText: form.cancellationText,
      ...(form.phone.trim() ? { phone: form.phone } : {}),
      ...(form.whatsapp.trim() ? { whatsapp: form.whatsapp } : {}),
      roomTypes: settings.roomTypes.map((t) => ({
        roomTypeId: t.roomTypeId,
        description: form.texts[t.roomTypeId] ?? '',
      })),
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const parsed = saveBookingSiteInputSchema.safeParse(input())
    if (!parsed.success) {
      const found: Record<string, string> = {}
      for (const issue of parsed.error.issues) {
        const [first, index] = issue.path
        const key =
          first === 'roomTypes' && typeof index === 'number'
            ? (settings.roomTypes[index]?.roomTypeId ?? 'form')
            : String(first ?? 'form')
        found[key] ??= issue.message
      }
      setErrors(found)
      return
    }
    setErrors({})
    // A new link breaks the old one wherever it's been shared: ask first.
    if (parsed.data.slug !== settings.slug && settings.on) {
      setConfirmSlug(true)
      return
    }
    save.mutate(input())
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      toast.success('Link copied')
    } catch {
      toast.error('Couldn’t copy. Select the link and copy it.')
    }
  }

  const canWrite = online
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <PageHeader
        title={TITLE}
        badge={
          settings.on && !settings.taxesSetUp ? (
            <StatusBadge tone="amber">Not open to guests yet</StatusBadge>
          ) : settings.on ? (
            <StatusBadge tone="emerald">Taking bookings</StatusBadge>
          ) : (
            <StatusBadge>Off</StatusBadge>
          )
        }
        description={DESCRIPTION}
        actions={
          <>
            {!online ? (
              <span className="self-center text-sm text-text-3">{NEEDS_CONNECTION}</span>
            ) : null}
            <a
              href={bookingSitePath(settings.slug)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 items-center gap-1.5 rounded-sm border border-border-strong bg-surface px-3 font-medium text-text hover:bg-surface-2 lg:h-10"
            >
              <ExternalLink className="size-4" aria-hidden="true" />
              Open the site
            </a>
          </>
        }
      />

      {settings.taxesSetUp ? null : <TaxesFirst settings={settings} />}

      <Card className="flex flex-col gap-5 p-5">
        <label htmlFor="site-on" className="flex cursor-pointer items-start gap-3">
          <Checkbox
            id="site-on"
            className="mt-1"
            checked={form.on}
            // Without taxes it can only be switched off.
            disabled={!canWrite || (!settings.taxesSetUp && !form.on)}
            aria-describedby={settings.taxesSetUp ? undefined : 'site-taxes-first'}
            onChange={(event) => set({ on: event.currentTarget.checked })}
          />
          <span className="flex flex-col">
            <span className="font-medium">Take bookings on the site</span>
            <span className="text-sm text-text-2">
              Off: the link says the hotel isn’t taking online bookings right now.
            </span>
          </span>
        </label>

        <div className="flex flex-col gap-2">
          <Field
            label="Link"
            prefix="/book/"
            value={form.slug}
            maxLength={60}
            autoCapitalize="none"
            spellCheck={false}
            readOnly={!canWrite}
            error={errors.slug}
            hint="Lowercase letters, digits and hyphens. Changing it breaks the old link."
            onChange={(event) => set({ slug: event.currentTarget.value })}
          />
          <div className="flex flex-wrap items-center gap-2">
            <span className="num min-w-0 truncate text-sm text-text-2">{link}</span>
            <Button size="sm" className="max-lg:h-11" onClick={() => void copy()}>
              <Copy className="size-3.5" aria-hidden="true" />
              Copy link
            </Button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Phone guests can call"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={form.phone}
            readOnly={!canWrite}
            error={errors.phone}
            hint="Shown on every page, and when nothing is free."
            onChange={(event) => set({ phone: event.currentTarget.value })}
          />
          <Field
            label="WhatsApp (optional)"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={form.whatsapp}
            readOnly={!canWrite}
            error={errors.whatsapp}
            onChange={(event) => set({ whatsapp: event.currentTarget.value })}
          />
        </div>

        <TextArea
          label="Anything to add about cancelling"
          value={form.cancellationText}
          max={SITE_CANCELLATION_MAX}
          readOnly={!canWrite}
          error={errors.cancellationText}
          hint="Optional. Guests already see your cancellation rules, written from the settings on this page."
          onChange={(cancellationText) => set({ cancellationText })}
        />

        <p className="text-sm text-text-2">
          <span className="num">
            Check-in from {settings.checkInTime} · check-out by {settings.checkOutTime}.
          </span>{' '}
          <PageNote
            page="hotels"
            text="Change the times in Settings › Hotels."
            ask="Ask your GM to change the times."
            newTab
          />
        </p>
      </Card>

      <Card className="flex flex-col gap-5 p-5">
        <div>
          <h2 className="text-md font-semibold">Photos and room texts</h2>
          <p className="text-sm text-text-2">
            These are the photos guests see: a cover, and up to six for each room type with two
            lines about it.
          </p>
        </div>
        <SitePhoto
          propertyId={settings.propertyId}
          url={settings.coverPhotoUrl}
          label="Cover photo"
          canWrite={canWrite}
        />
        <ul className="flex flex-col divide-y divide-border">
          {settings.roomTypes.map((type) => (
            <li key={type.roomTypeId} className="flex flex-col gap-3 py-4">
              <TextArea
                label={type.name}
                value={form.texts[type.roomTypeId] ?? ''}
                max={SITE_DESCRIPTION_MAX}
                rows={2}
                readOnly={!canWrite}
                error={errors[type.roomTypeId]}
                placeholder="32 m² · king bed · city view"
                onChange={(text) => set({ texts: { ...form.texts, [type.roomTypeId]: text } })}
              />
              <RoomPhotos propertyId={settings.propertyId} type={type} canWrite={canWrite} />
            </li>
          ))}
        </ul>
      </Card>

      <div className="flex justify-end">
        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="max-lg:h-11"
          loading={save.isPending}
          disabled={!canWrite}
        >
          Save changes
        </Button>
      </div>

      <SitePayment settings={settings} canWrite={canWrite} />

      <SitePlans settings={settings} canWrite={canWrite} />

      {confirmSlug ? (
        <ConfirmDialog
          title="Change the link?"
          confirmLabel="Change link"
          pending={save.isPending}
          onConfirm={() => save.mutate(input())}
          onClose={() => setConfirmSlug(false)}
        >
          <p>
            <span className="num">{bookingSitePath(settings.slug)}</span> stops working. Anywhere
            you’ve shared it (Instagram, WhatsApp, Google) needs the new link.
          </p>
        </ConfirmDialog>
      ) : null}
    </form>
  )
}
