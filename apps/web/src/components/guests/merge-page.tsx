// Merge two possible duplicates (spec: "Merge"; design #41's compare view): the two profiles side by
// side, which one is kept, and for each field that differs whose value stays. Stays, notes, chats
// and messages move to the kept profile; VIP, preferences and the blacklist are joined. No undo.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { MERGE_FIELDS, type MergeField, type MergeSide } from '@vento/shared'
import { countryOf } from '@vento/shared/countries'
import { ArrowLeft, GitMerge } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { naira } from '@/components/reservations/format'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Segmented } from '@/components/ui/segmented'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { usePageTitle } from '@/lib/title'
import { useOnline } from '@/offline/connection'
import { contactLine, fullName, lastStayLine, staysLabel } from './format'
import { GuestsTabs } from './guests-tabs'
import {
  defaultChoices,
  mergeFieldsFor,
  mergeFieldValue,
  profileChoiceLabel,
  type Side,
} from './merge-model'

const FIELD_LABELS: Record<MergeField, string> = {
  title: 'Title',
  names: 'Names',
  phone: 'Phone',
  email: 'Email',
  nationality: 'Nationality',
}

const NOT_GIVEN = 'Not given'

// "Ghana", not "GH" (D48); an unknown code shows as it is.
const countryName = (code: string) => countryOf(code)?.name ?? code

function fieldLabel(side: MergeSide, field: MergeField): string {
  const value = mergeFieldValue(side, field)
  if (!value) return field === 'nationality' ? NOT_GIVEN : 'None'
  return field === 'nationality' ? countryName(value) : value
}

export function MergePage({ a, b }: { a: string | undefined; b: string | undefined }) {
  usePageTitle('Merge guests')
  const me = useMe()
  const canMerge = me.can('guest.blacklist_merge')
  const compare = useQuery({
    ...orpc.guests.compare.queryOptions({ input: { a: a ?? '', b: b ?? '' } }),
    enabled: canMerge && Boolean(a && b) && a !== b,
    retry: false,
  })
  if (me.isPending) return <RowsSkeleton rows={5} label="Loading the two profiles" />
  if (!canMerge) {
    return (
      <NoAccess what="merging guests" ask="Ask your GM or front office manager to merge them." />
    )
  }
  const back = (
    <Link
      to="/guests"
      search={{ view: 'duplicates' }}
      className="inline-flex min-h-11 w-fit items-center gap-1.5 font-medium text-pri-ink hover:underline lg:min-h-0"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      Possible duplicates
    </Link>
  )
  // The heading shows in every state, so the page always has its h1 (D33).
  return (
    <div className="flex flex-col gap-5">
      <GuestsTabs />
      {back}
      <PageHeader
        scope="group-wide"
        title="Merge guests"
        description="Choose the profile to keep and the details it keeps. The other profile is archived and points to it."
      />
      {!a || !b || a === b ? (
        <EmptyState icon={GitMerge} className="border-dashed shadow-none">
          Pick two profiles from Possible duplicates to compare them.
        </EmptyState>
      ) : compare.isPending ? (
        <RowsSkeleton rows={5} label="Loading the two profiles" />
      ) : !compare.data ? (
        <div className="flex flex-col gap-3">
          <p role="alert" className="font-medium">
            {problemMessage(compare.error)}
          </p>
          <LoadError onRetry={() => compare.refetch()} retrying={compare.isFetching} />
        </div>
      ) : (
        <Compare sides={compare.data} />
      )}
    </div>
  )
}

function Compare({ sides }: { sides: { a: MergeSide; b: MergeSide } }) {
  const online = useOnline()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // The profile with more stays is kept unless chosen otherwise: fewer stays move.
  const [kept, setKept] = useState<Side>(sides.b.stays > sides.a.stays ? 'b' : 'a')
  const [chosen, setChosen] = useState<Record<MergeField, Side>>(() =>
    defaultChoices(sides.a, sides.b, kept),
  )
  const [confirming, setConfirming] = useState(false)
  const keptSide = sides[kept]
  const otherSide = sides[kept === 'a' ? 'b' : 'a']
  const merge = useMutation({
    mutationFn: () =>
      api.guests.merge({
        keptId: keptSide.id,
        otherId: otherSide.id,
        fields: mergeFieldsFor(kept, chosen),
      }),
    onSuccess: (done) => {
      setConfirming(false)
      toast.success('Profiles merged')
      void queryClient.invalidateQueries({ queryKey: orpc.guests.key() })
      void navigate({ to: '/guests/$guestId', params: { guestId: done.id } })
    },
  })
  const differing = MERGE_FIELDS.filter(
    (field) => mergeFieldValue(sides.a, field) !== mergeFieldValue(sides.b, field),
  )
  const pickKept = (next: Side) => {
    setKept(next)
    setChosen(defaultChoices(sides.a, sides.b, next))
  }

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        {(['a', 'b'] as const).map((side) => (
          <SideCard key={side} side={sides[side]} kept={kept === side} />
        ))}
      </div>
      <Card className="flex flex-col gap-5 p-5">
        <Segmented
          label="Profile to keep"
          value={kept}
          options={[
            { value: 'a', label: profileChoiceLabel(sides.a, sides.b) },
            { value: 'b', label: profileChoiceLabel(sides.b, sides.a) },
          ]}
          hint="Its stays count and history stay; the other profile's join them."
          onChange={pickKept}
        />
        {differing.length ? (
          differing.map((field) => (
            <Segmented
              key={field}
              label={FIELD_LABELS[field]}
              value={chosen[field]}
              options={[
                { value: 'a', label: fieldLabel(sides.a, field) },
                { value: 'b', label: fieldLabel(sides.b, field) },
              ]}
              onChange={(next) => setChosen((now) => ({ ...now, [field]: next }))}
            />
          ))
        ) : (
          <p className="text-text-2">Both profiles have the same details.</p>
        )}
        <ul className="flex flex-col gap-1 text-sm text-text-2">
          <li>VIP if either is. Preferences from both (up to 20).</li>
          <li>Blacklisted if either is; both reasons stay in the history.</li>
          <li>
            ID on file:{' '}
            {keptSide.idOnFile
              ? "the kept profile's stays."
              : otherSide.idOnFile
                ? "the other profile's moves to the kept one."
                : 'none on either.'}
          </li>
        </ul>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="primary"
            size="lg"
            className="max-lg:h-11 max-sm:w-full"
            disabled={!online}
            title={online ? undefined : 'Merging needs a connection.'}
            onClick={() => {
              merge.reset()
              setConfirming(true)
            }}
          >
            <GitMerge className="size-4" aria-hidden="true" />
            Merge
          </Button>
        </div>
      </Card>
      <Dialog
        open={confirming}
        onClose={() => {
          if (!merge.isPending) setConfirming(false)
        }}
        title="Merge into one profile?"
        description="Stays, notes and chats move to the kept profile. This can't be undone."
        footer={
          <>
            <Button onClick={() => setConfirming(false)} disabled={merge.isPending}>
              Cancel
            </Button>
            <Button variant="primary" loading={merge.isPending} onClick={() => merge.mutate()}>
              Merge
            </Button>
          </>
        }
      >
        {merge.error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(merge.error)}
          </p>
        ) : (
          <p className="text-text-2">
            Keeping {fullName(keptSide)}. {fullName(otherSide)}'s {staysLabel(otherSide.stays)} and{' '}
            {otherSide.notes === 1 ? '1 note' : `${otherSide.notes} notes`} move to it.
          </p>
        )}
      </Dialog>
    </>
  )
}

function SideCard({ side, kept }: { side: MergeSide; kept: boolean }) {
  return (
    <Card className={kept ? 'p-5 ring-2 ring-pri-line' : 'p-5'}>
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to="/guests/$guestId"
          params={{ guestId: side.id }}
          className="font-semibold break-words hover:text-pri-ink hover:underline"
        >
          {fullName(side)}
        </Link>
        {kept ? <StatusBadge tone="blue">Kept</StatusBadge> : null}
        {side.vip ? <StatusBadge tone="amber">VIP</StatusBadge> : null}
        {side.blacklisted ? <StatusBadge tone="rose">Blacklisted</StatusBadge> : null}
      </div>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-text-3">Contact</dt>
        <dd className="num break-all">{contactLine(side)}</dd>
        <dt className="text-text-3">Nationality</dt>
        <dd>{side.nationality ? countryName(side.nationality) : NOT_GIVEN}</dd>
        <dt className="text-text-3">Stays</dt>
        <dd className="num">
          {staysLabel(side.stays)} · {naira(side.spent)} spent
        </dd>
        <dt className="text-text-3">Last stay</dt>
        <dd className="num">{lastStayLine(side)}</dd>
        <dt className="text-text-3">Preferences</dt>
        <dd>{side.preferences.length ? side.preferences.join(', ') : 'None'}</dd>
        <dt className="text-text-3">Notes</dt>
        <dd className="num">{side.notes}</dd>
        <dt className="text-text-3">ID on file</dt>
        <dd>{side.idOnFile ? 'Yes' : 'No'}</dd>
        {side.blacklistReason ? (
          <>
            <dt className="text-text-3">Blacklisted</dt>
            <dd className="break-words text-ro">{side.blacklistReason}</dd>
          </>
        ) : null}
      </dl>
    </Card>
  )
}
