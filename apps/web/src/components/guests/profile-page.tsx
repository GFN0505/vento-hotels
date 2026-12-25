// A guest's profile (spec: "Profile"; design #10 GuestProfile): who they are (contact masked, Show
// for people who correct details), VIP and Blacklisted, the stays at every hotel the member may see
// with what was spent, preferences and notes. Group data, the same under any hotel; it needs a
// connection. A merged profile's link opens the kept one.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { formatPhone, GUEST_READERS, type GuestProfile } from '@vento/shared'
import { Eye, Pencil, ShieldAlert, ShieldCheck } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { dateLabel, initials, naira } from '@/components/reservations/format'
import { useCountries } from '@/components/reservations/use-countries'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { usePageTitle } from '@/lib/title'
import { useOnline } from '@/offline/connection'
import { BlacklistBanner } from './blacklist-banner'
import { fullName, staysLabel } from './format'
import { NotesCard, PreferencesCard } from './profile-notes'
import { StaysCard } from './profile-stays'

const EditGuestDialog = lazy(() =>
  import('./edit-guest-dialog').then((module) => ({ default: module.EditGuestDialog })),
)

export function ProfilePage({ guestId }: { guestId: string }) {
  const me = useMe()
  const online = useOnline()
  const navigate = useNavigate()
  const canRead = GUEST_READERS.some((p) => me.can(p))
  const query = useQuery({
    ...orpc.guests.get.queryOptions({ input: { id: guestId } }),
    enabled: canRead,
  })
  const profile = query.data
  usePageTitle(profile ? fullName(profile) : 'Guest profile')
  // A merged profile's link: show the kept one at its own address.
  useEffect(() => {
    if (profile?.mergedFromId && profile.id !== guestId) {
      void navigate({ to: '/guests/$guestId', params: { guestId: profile.id }, replace: true })
    }
  }, [profile, guestId, navigate])

  if (me.isPending || (canRead && query.isPending)) {
    return <RowsSkeleton rows={6} label="Loading the guest profile" />
  }
  if (!canRead) return <NoAccess what="guest profiles" ask="Ask your GM if you need them." />
  if (!profile) {
    if (errorCode(query.error) === 'NOT_FOUND') {
      return (
        <EmptyState icon={ShieldAlert} className="border-dashed shadow-none">
          We couldn't find that guest. They may have been merged into another profile.
        </EmptyState>
      )
    }
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">Couldn't load this guest.</p>
        <LoadError
          subject="this guest"
          onRetry={() => query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    )
  }
  return <Profile profile={profile} online={online} />
}

function Profile({ profile, online }: { profile: GuestProfile; online: boolean }) {
  // The app's one offline banner says what this page can't do offline (D28).
  useOfflineNote('Changes to this profile need a connection.')
  const queryClient = useQueryClient()
  const countries = useCountries()
  const [editing, setEditing] = useState(false)
  const [blacklisting, setBlacklisting] = useState(false)
  const [contact, setContact] = useState<{ phone: string | null; email: string | null }>()
  const saved = (next: GuestProfile) => {
    queryClient.setQueryData(orpc.guests.get.queryKey({ input: { id: profile.id } }), next)
    void queryClient.invalidateQueries({ queryKey: orpc.guests.list.key() })
  }
  const show = useMutation({
    mutationFn: () => api.guests.contact({ id: profile.id }),
    onSuccess: setContact,
    onError: (error) => toast.error(problemMessage(error)),
  })
  const vip = useMutation({
    mutationFn: (next: boolean) => api.guests.setVip({ id: profile.id, vip: next }),
    onSuccess: (next) => {
      saved(next)
      toast.success(
        next.vip ? `${fullName(next)} is a VIP` : `${fullName(next)} is no longer a VIP`,
      )
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const blacklist = useMutation({
    mutationFn: (reason: string) =>
      profile.blacklist
        ? api.guests.liftBlacklist({ id: profile.id, reason })
        : api.guests.blacklist({ id: profile.id, reason }),
    onSuccess: (next) => {
      saved(next)
      setBlacklisting(false)
      toast.success(next.blacklist ? 'Guest blacklisted' : 'Blacklist lifted')
    },
  })
  const nationality = profile.nationality
    ? (countries?.find((c) => c.code === profile.nationality)?.demonym ?? profile.nationality)
    : 'Nationality not given'
  const contactParts = contact
    ? [contact.phone ? formatPhone(contact.phone) : null, contact.email]
    : [profile.maskedPhone, profile.maskedEmail]

  return (
    <div className="flex flex-col gap-5">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-5">
          <div className="flex min-w-0 items-start gap-3.5">
            <span
              aria-hidden="true"
              className="grid size-12 flex-none place-items-center rounded-full bg-pri-soft text-md font-semibold text-pri-ink"
            >
              {initials(profile.firstName, profile.lastName)}
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <PageHeader
                scope="group-wide"
                title={<span className="break-words">{fullName(profile)}</span>}
                badge={
                  <span className="flex flex-wrap gap-1.5">
                    {profile.vip ? <StatusBadge tone="amber">VIP</StatusBadge> : null}
                    {profile.blacklist ? <StatusBadge tone="rose">Blacklisted</StatusBadge> : null}
                  </span>
                }
              />
              <p className="num flex flex-wrap items-center gap-x-1.5 text-sm text-text-2">
                <span className="break-all">
                  {contactParts.filter(Boolean).join(' · ') || 'No contact'}
                </span>
                {profile.can.showContact && !contact ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-lg:h-11"
                    disabled={!online}
                    loading={show.isPending}
                    onClick={() => show.mutate()}
                  >
                    <Eye className="size-4" aria-hidden="true" />
                    Show
                  </Button>
                ) : null}
              </p>
              <p className="text-sm text-text-3">
                {nationality} · guest since {dateLabel(profile.since.slice(0, 10))}
                {profile.idOnFile
                  ? ` · ID on file: ${profile.idOnFile.type} ${profile.idOnFile.masked}`
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {profile.can.blacklist ? (
              <Button
                variant={profile.blacklist ? 'default' : 'ghost'}
                className={profile.blacklist ? 'max-lg:h-11' : 'text-ro max-lg:h-11'}
                disabled={!online}
                onClick={() => {
                  blacklist.reset()
                  setBlacklisting(true)
                }}
              >
                {profile.blacklist ? (
                  <ShieldCheck className="size-4" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="size-4" aria-hidden="true" />
                )}
                {profile.blacklist ? 'Lift blacklist' : 'Blacklist'}
              </Button>
            ) : null}
            {profile.can.edit ? (
              <Button className="max-lg:h-11" disabled={!online} onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden="true" />
                Edit
              </Button>
            ) : null}
          </div>
        </div>
        {profile.blacklist ? (
          <div className="px-5 pb-4">
            <BlacklistBanner reason={profile.blacklist.reason} />
          </div>
        ) : null}
        <dl className="grid grid-cols-2 gap-4 border-t border-border px-5 py-3.5 sm:grid-cols-3">
          <div className="flex flex-col">
            <dt className="text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
              Stays
            </dt>
            <dd className="num font-medium">{staysLabel(profile.stays)}</dd>
          </div>
          <div className="flex flex-col">
            <dt className="text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
              Total spent
            </dt>
            <dd className="num font-medium">{naira(profile.spent)}</dd>
          </div>
          <div className="flex flex-col">
            <dt className="text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
              VIP
            </dt>
            <dd>
              {profile.can.edit ? (
                <span className="flex min-h-11 items-center gap-2 lg:min-h-0">
                  <Checkbox
                    id="guest-vip"
                    checked={profile.vip}
                    disabled={!online || vip.isPending}
                    onChange={(event) => vip.mutate(event.target.checked)}
                  />
                  <label htmlFor="guest-vip" className="font-medium">
                    VIP guest
                  </label>
                </span>
              ) : (
                <span className="font-medium">{profile.vip ? 'Yes' : 'No'}</span>
              )}
            </dd>
          </div>
        </dl>
      </Card>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <StaysCard guestId={profile.id} />
        <div className="flex min-w-0 flex-col gap-5">
          <PreferencesCard profile={profile} online={online} onSaved={saved} />
          <NotesCard profile={profile} online={online} onSaved={saved} />
          {profile.blacklistHistory.length ? (
            <Card className="overflow-hidden">
              <h2 className="border-b border-border px-5 py-3.5 text-[15px] font-semibold">
                Blacklist history
              </h2>
              <ul className="divide-y divide-border">
                {profile.blacklistHistory.map((event) => (
                  <li
                    key={`${event.at}-${event.action}`}
                    className="flex flex-col gap-0.5 px-5 py-3"
                  >
                    <span className="text-sm font-medium">
                      {event.action === 'blacklisted' ? 'Blacklisted' : 'Lifted'} · {event.reason}
                    </span>
                    <span className="num text-sm text-text-3">
                      {event.byName} · {dateLabel(event.at.slice(0, 10))}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
      {editing ? (
        <Suspense fallback={null}>
          <EditGuestDialog
            profile={profile}
            onClose={() => setEditing(false)}
            onSaved={(next) => {
              saved(next)
              setContact(undefined)
              setEditing(false)
            }}
          />
        </Suspense>
      ) : null}
      <ReasonDialog
        open={blacklisting}
        title={
          profile.blacklist
            ? `Lift the blacklist on ${fullName(profile)}?`
            : `Blacklist ${fullName(profile)}?`
        }
        description={
          profile.blacklist
            ? 'The desk stops seeing the warning at booking and check-in.'
            : 'Everyone who books or checks in this guest sees the reason. Hotels that block blacklisted guests refuse them at the desk.'
        }
        label="Reason"
        hint="5 to 500 characters. Recorded with your name."
        confirmLabel={profile.blacklist ? 'Lift blacklist' : 'Blacklist'}
        destructive={!profile.blacklist}
        pending={blacklist.isPending}
        error={blacklist.error ? problemMessage(blacklist.error) : undefined}
        onConfirm={(reason) => blacklist.mutate(reason)}
        onClose={() => setBlacklisting(false)}
      />
    </div>
  )
}
