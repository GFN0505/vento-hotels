// One group: its hotels with their senders, its modules and add-ons with their switches, the
// Vento changes made to it, and Open support view. Every change asks for a reason.

import { LoadError, Loading, PageTitle, Table, td, th } from '@admin/components/page'
import { api, orpc, problemText } from '@admin/lib/api'
import { actionWords, dateTime, day } from '@admin/lib/format'
import { GroupStatus, Owners } from '@admin/pages/group-status'
import { ORPCError } from '@orpc/client'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { DEFAULT_SMS_SENDER, FREE_MAIL_MESSAGE, isFreeMail } from '@vento/shared'
import type { GroupDetail, GroupFeature, GroupHotel } from '@vento/shared/admin'
import { ArrowLeft, Eye, Sparkles } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { StatusBadge } from '@/components/ui/status-badge'

const route = getRouteApi('/staff/groups/$groupId')
export const REASON_HINT = "Kept in Vento's activity. The group's audit log shows it too."
export const TEAM_REASON_HINT = "Kept in Vento's activity."

export function GroupPage() {
  const { groupId } = route.useParams()
  const group = useQuery(orpc.groups.get.queryOptions({ input: { id: groupId } }))
  if (group.isPending) return <Loading />
  if (group.isError) {
    return <LoadError error={group.error} onRetry={() => void group.refetch()} />
  }
  return <GroupView group={group.data} />
}

// When the group started on Vento: its sign-up, or an earlier go-live (a group set up, or seeded,
// after its hotels were already running).
function onVentoSince(group: GroupDetail): string {
  const signedUp = group.createdAt.slice(0, 10)
  const live = group.hotels.flatMap((hotel) => (hotel.liveSince ? [hotel.liveSince] : []))
  return [signedUp, ...live].sort()[0] ?? signedUp
}

function GroupView({ group }: { group: GroupDetail }) {
  const [supportOpen, setSupportOpen] = useState(false)
  const liveHotels = group.hotels.filter((hotel) => !hotel.archived)
  return (
    <>
      <Link to="/" className="mb-3 inline-flex items-center gap-1 text-text-2 hover:text-text">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Groups
      </Link>
      <PageTitle
        title={group.name}
        description={
          <>
            {group.ownerName ? `Owner ${group.ownerName}` : 'No owner'}
            {group.ownerEmail ? ` (${group.ownerEmail})` : ''} · on Vento since{' '}
            {day(onVentoSince(group))}
          </>
        }
        actions={
          <>
            <Link
              to="/groups/$groupId/ask-vento"
              params={{ groupId: group.id }}
              className={buttonVariants()}
            >
              <Sparkles className="size-4" aria-hidden="true" />
              Ask Vento usage
            </Link>
            <Button
              variant="primary"
              onClick={() => setSupportOpen(true)}
              disabled={liveHotels.length === 0}
            >
              <Eye className="size-4" aria-hidden="true" />
              Open support view
            </Button>
          </>
        }
      />
      <div className="flex flex-col gap-8">
        <GroupStatus group={group} />
        <Hotels group={group} />
        <Features group={group} />
        <Owners group={group} />
        <RecentChanges group={group} />
      </div>
      <SupportDialog
        open={supportOpen}
        group={group}
        hotels={liveHotels}
        onClose={() => setSupportOpen(false)}
      />
    </>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <h2 className="text-md font-semibold">{title}</h2>
      {children}
    </section>
  )
}

// --- Hotels and their senders -------------------------------------------------------------------

type SenderEdit = { hotel: GroupHotel; kind: 'sms' | 'email' }

function Hotels({ group }: { group: GroupDetail }) {
  const [editing, setEditing] = useState<SenderEdit>()
  return (
    <Section title="Hotels">
      <Table label="Hotels">
        <thead>
          <tr>
            <th className={th}>Hotel</th>
            <th className={th}>Status</th>
            <th className={th}>SMS sender</th>
            <th className={th}>Email sender</th>
          </tr>
        </thead>
        <tbody>
          {group.hotels.map((hotel) => (
            <tr key={hotel.id}>
              <td className={td}>
                <span className="font-medium">{hotel.name}</span>
                <div className="text-[12px] text-text-3">
                  {[hotel.bookingPrefix, hotel.state].filter(Boolean).join(' · ')}
                </div>
              </td>
              <td className={td}>
                {hotel.archived ? (
                  <StatusBadge tone="slate">Archived</StatusBadge>
                ) : hotel.liveSince ? (
                  <StatusBadge tone="emerald">Live since {day(hotel.liveSince)}</StatusBadge>
                ) : (
                  <StatusBadge tone="amber">Setting up</StatusBadge>
                )}
              </td>
              <td className={td}>
                <div className="flex items-center justify-between gap-2">
                  <span>{hotel.smsSender}</span>
                  {hotel.archived ? null : (
                    <Button
                      size="sm"
                      aria-label={`Change SMS sender for ${hotel.name}`}
                      onClick={() => setEditing({ hotel, kind: 'sms' })}
                    >
                      Change
                    </Button>
                  )}
                </div>
              </td>
              <td className={td}>
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 break-all">
                    {hotel.emailFromAddress ? (
                      <>
                        {hotel.emailFromAddress}
                        <span className="mt-1 block">
                          {hotel.emailVerified ? (
                            <StatusBadge tone="emerald">Verified</StatusBadge>
                          ) : (
                            <StatusBadge tone="rose">Not verified · emails fail</StatusBadge>
                          )}
                        </span>
                      </>
                    ) : (
                      <>
                        {hotel.sharedAddress ?? `${hotel.emailSender}@…`}
                        <span className="block text-[12px] text-text-3">Shared Vento domain</span>
                      </>
                    )}
                  </span>
                  {hotel.archived ? null : (
                    <Button
                      size="sm"
                      aria-label={`Change email sender for ${hotel.name}`}
                      onClick={() => setEditing({ hotel, kind: 'email' })}
                    >
                      Change
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      {editing ? (
        <SenderDialog group={group} edit={editing} onClose={() => setEditing(undefined)} />
      ) : null}
    </Section>
  )
}

// A rough shape check, so a typo is caught in the field; the API checks it properly.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function SenderDialog({
  group,
  edit,
  onClose,
}: {
  group: GroupDetail
  edit: SenderEdit
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const sms = edit.kind === 'sms'
  const [error, setError] = useState<string>()
  const [fieldError, setFieldError] = useState<string>()
  // Save waits for a change, so the activity never says "changed" with the same before and after.
  const [changed, setChanged] = useState(false)
  const current = sms ? edit.hotel.smsSender : (edit.hotel.emailFromAddress ?? '')
  const save = useMutation({
    mutationFn: async (input: { value: string; reason: string }): Promise<unknown> =>
      sms
        ? api.switches.smsSender({
            organizationId: group.id,
            propertyId: edit.hotel.id,
            sender: input.value,
            reason: input.reason,
          })
        : api.switches.emailSender({
            organizationId: group.id,
            propertyId: edit.hotel.id,
            address: input.value,
            reason: input.reason,
          }),
    onSuccess: async () => {
      toast.success(`${sms ? 'SMS' : 'Email'} sender saved for ${edit.hotel.name}`)
      await queryClient.invalidateQueries({ queryKey: orpc.groups.key() })
      onClose()
    },
    // An answer about the address (refused domain, personal mail) shows under the field; anything
    // else (nothing changed, no connection, the default ticked so there's no field) in the banner.
    onError: (failure, input) => {
      const text = problemText(failure)
      const aboutAddress =
        !sms &&
        input.value !== 'default' &&
        failure instanceof ORPCError &&
        failure.code === 'BAD_REQUEST' &&
        !text.includes('Nothing changed')
      if (aboutAddress) setFieldError(text)
      else setError(text)
    },
  })

  function submit(event: FormEvent<HTMLFormElement>, useDefault = false) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = useDefault ? 'default' : String(form.get('value')).trim()
    const reason = String(form.get('reason')).trim()
    if (!value) return setFieldError(sms ? 'Enter the sender ID.' : 'Enter the address.')
    if (!sms && !useDefault && !EMAIL.test(value)) {
      return setFieldError('Enter a full address, like reservations@korahotels.com.')
    }
    if (!sms && !useDefault && isFreeMail(value)) return setFieldError(FREE_MAIL_MESSAGE)
    setFieldError(undefined)
    if (reason.length < 3) return setError('Add a reason so the activity says why.')
    setError(undefined)
    save.mutate({ value, reason })
  }

  const formId = `sender-${edit.kind}`
  return (
    <Dialog
      open
      onClose={() => {
        if (!save.isPending) onClose()
      }}
      title={`${sms ? 'SMS' : 'Email'} sender for ${edit.hotel.name}`}
      description={
        sms
          ? 'Use the sender ID exactly as Termii registered it for this hotel (3 to 11 letters, digits or spaces).'
          : "An address on the hotel's own domain, verified in ZeptoMail first, or every email from this hotel fails."
      }
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={save.isPending}
            disabled={!changed}
          >
            {sms ? 'Save SMS sender' : 'Save email sender'}
          </Button>
        </>
      }
    >
      <SenderForm
        formId={formId}
        sms={sms}
        current={current}
        error={error}
        fieldError={fieldError}
        onChange={(value, useDefault) =>
          setChanged(
            useDefault
              ? current !== (sms ? DEFAULT_SMS_SENDER : '')
              : value.trim().toLowerCase() !== current.toLowerCase(),
          )
        }
        onSubmit={submit}
      />
    </Dialog>
  )
}

function SenderForm({
  formId,
  sms,
  current,
  error,
  fieldError,
  onChange,
  onSubmit,
}: {
  formId: string
  sms: boolean
  current: string
  error: string | undefined
  fieldError: string | undefined
  onChange: (value: string, useDefault: boolean) => void
  onSubmit: (event: FormEvent<HTMLFormElement>, useDefault?: boolean) => void
}) {
  const [useDefault, setUseDefault] = useState(false)
  const [value, setValue] = useState(current)
  return (
    <form
      id={formId}
      onSubmit={(event) => onSubmit(event, useDefault)}
      className="flex flex-col gap-4"
      noValidate
    >
      {error ? (
        <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
          {error}
        </p>
      ) : null}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={useDefault}
          onChange={(event) => {
            setUseDefault(event.target.checked)
            onChange(value, event.target.checked)
          }}
          className="size-4 accent-[var(--pri)]"
        />
        {sms ? "Back to Vento's default (Vento)" : 'Back to the shared domain'}
      </label>
      {useDefault ? null : (
        <Field
          label={sms ? 'Sender ID' : 'From address'}
          name="value"
          value={value}
          onChange={(event) => {
            setValue(event.target.value)
            onChange(event.target.value, false)
          }}
          error={fieldError}
          placeholder={sms ? 'KoraHotels' : 'reservations@korahotels.com'}
          maxLength={sms ? 11 : 200}
          autoFocus
        />
      )}
      <Field label="Reason" name="reason" hint={REASON_HINT} maxLength={500} />
    </form>
  )
}

// --- Modules and add-ons ------------------------------------------------------------------------

type Change = { feature: GroupFeature; to: 'on' | 'off' | 'reset' }
// The bulk bar's change: every selected feature switched the same way, with one reason.
type BulkChange = { features: GroupFeature[]; to: 'on' | 'off' }

const WHY: Record<GroupFeature['why'], string> = {
  released: 'On for every group',
  'not released': 'Off for every group until released',
  'switched on': 'Switched on for this group',
  'switched off': 'Switched off for this group',
}

const plural = (count: number) => (count === 1 ? '1 module' : `${count} modules`)

function Features({ group }: { group: GroupDetail }) {
  const queryClient = useQueryClient()
  const [change, setChange] = useState<Change>()
  const [bulk, setBulk] = useState<BulkChange>()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const ids = useId()
  const [error, setError] = useState<string>()
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: orpc.groups.key() })
    setChange(undefined)
    setBulk(undefined)
  }
  const save = useMutation({
    mutationFn: (input: Change & { reason: string }) =>
      api.switches.feature({
        organizationId: group.id,
        feature: input.feature.feature,
        to: input.to,
        reason: input.reason,
      }),
    onSuccess: async (_, input) => {
      toast.success(
        input.to === 'reset'
          ? `${input.feature.label} is back to the default for ${group.name}`
          : `${input.feature.label} switched ${input.to} for ${group.name}`,
      )
      await done()
    },
    onError: (failure) => setError(problemText(failure)),
  })
  const saveBulk = useMutation({
    mutationFn: (input: BulkChange & { reason: string }) =>
      api.switches.features({
        organizationId: group.id,
        features: input.features.map((feature) => feature.feature),
        to: input.to,
        reason: input.reason,
      }),
    onSuccess: async (_, input) => {
      toast.success(`${plural(input.features.length)} switched ${input.to} for ${group.name}`)
      setSelected(new Set())
      await done()
    },
    onError: (failure) => setError(problemText(failure)),
  })

  const chosen = group.features.filter((feature) => selected.has(feature.feature))
  const allChosen = chosen.length === group.features.length
  const toggle = (key: string) =>
    setSelected((now) => {
      const next = new Set(now)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const openBulk = (to: 'on' | 'off') => {
    setError(undefined)
    setBulk({ features: chosen, to })
  }

  return (
    <Section title="Modules and add-ons">
      {group.everythingOnHere ? (
        <p className="mb-3 rounded-lg bg-am-bg px-3 py-2 text-[13px] text-am">
          This server turns every module on for testing, so its hotels see everything. Below is what
          this group has on its own, as it would be on the live server.
        </p>
      ) : null}
      <Card className="divide-y divide-border p-0">
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-3 bg-surface-2 px-4 py-2">
          <label
            htmlFor={`${ids}-all`}
            className="flex cursor-pointer items-center gap-3 py-1 font-medium"
          >
            <Checkbox
              id={`${ids}-all`}
              checked={allChosen}
              ref={(input) => {
                if (input) input.indeterminate = chosen.length > 0 && !allChosen
              }}
              onChange={() =>
                setSelected(
                  allChosen ? new Set() : new Set(group.features.map((feature) => feature.feature)),
                )
              }
            />
            {chosen.length === 0 ? 'Select all' : `${plural(chosen.length)} selected`}
          </label>
          {chosen.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => openBulk('on')}>
                Switch on
              </Button>
              <Button size="sm" onClick={() => openBulk('off')}>
                Switch off
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
            </div>
          ) : null}
        </div>
        {group.features.map((feature) => (
          <div
            key={feature.feature}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
          >
            <label
              htmlFor={`${ids}-${feature.feature}`}
              className="flex min-w-0 cursor-pointer items-start gap-3"
            >
              <Checkbox
                id={`${ids}-${feature.feature}`}
                className="mt-1"
                checked={selected.has(feature.feature)}
                onChange={() => toggle(feature.feature)}
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {feature.label}
                  {feature.addOnOf ? (
                    <StatusBadge tone="blue">Add-on · {feature.addOnOf}</StatusBadge>
                  ) : null}
                </span>
                <span className="text-[12px] text-text-2">
                  {feature.why === 'switched on' && !feature.on && feature.addOnOf
                    ? `Switched on for this group, but waits for ${feature.addOnOf} to be on`
                    : WHY[feature.why]}
                  {feature.reason ? ` · ${feature.reason}` : ''}
                </span>
              </span>
            </label>
            <div className="flex items-center gap-2">
              <StatusBadge tone={feature.on ? 'emerald' : 'slate'}>
                {feature.on ? 'On' : 'Off'}
              </StatusBadge>
              <Button
                size="sm"
                aria-label={`${feature.on ? 'Switch off' : 'Switch on'} ${feature.label}`}
                onClick={() => {
                  setError(undefined)
                  setChange({ feature, to: feature.on ? 'off' : 'on' })
                }}
              >
                {feature.on ? 'Switch off' : 'Switch on'}
              </Button>
              {feature.why === 'switched on' || feature.why === 'switched off' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Back to default for ${feature.label}`}
                  onClick={() => {
                    setError(undefined)
                    setChange({ feature, to: 'reset' })
                  }}
                >
                  Back to default
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </Card>
      <ReasonDialog
        open={change !== undefined}
        title={
          change
            ? change.to === 'reset'
              ? `Set ${change.feature.label} back to the default for ${group.name}?`
              : `Switch ${change.to} ${change.feature.label} for ${group.name}?`
            : ''
        }
        description={
          change?.to === 'off'
            ? 'Its members stop seeing it. Its data is kept.'
            : change?.to === 'on'
              ? 'Its members see it on their next page. Nothing else changes.'
              : 'It follows the catalog again: on when released for everyone.'
        }
        label="Reason"
        hint={REASON_HINT}
        confirmLabel={
          change
            ? change.to === 'reset'
              ? 'Back to default'
              : `Switch ${change.to} ${change.feature.label}`
            : ''
        }
        destructive={change?.to === 'off'}
        pending={save.isPending}
        error={error}
        onConfirm={(reason) => change && save.mutate({ ...change, reason })}
        onClose={() => setChange(undefined)}
      />
      <ReasonDialog
        open={bulk !== undefined}
        title={bulk ? `Switch ${bulk.to} ${plural(bulk.features.length)} for ${group.name}?` : ''}
        description={
          bulk
            ? `${bulk.features.map((feature) => feature.label).join(', ')}. ${
                bulk.to === 'off'
                  ? 'Its members stop seeing them. Their data is kept.'
                  : 'Its members see them on their next page. Nothing else changes.'
              }`
            : ''
        }
        label="Reason"
        hint={REASON_HINT}
        confirmLabel={bulk ? `Switch ${bulk.to} ${plural(bulk.features.length)}` : ''}
        destructive={bulk?.to === 'off'}
        pending={saveBulk.isPending}
        error={error}
        onConfirm={(reason) => bulk && saveBulk.mutate({ ...bulk, reason })}
        onClose={() => setBulk(undefined)}
      />
    </Section>
  )
}

// --- Recent Vento changes -----------------------------------------------------------------------

function RecentChanges({ group }: { group: GroupDetail }) {
  return (
    <Section title="Recent Vento changes">
      {group.recentActivity.length === 0 ? (
        <p className="text-text-2">No Vento changes to this group yet.</p>
      ) : (
        <Card className="divide-y divide-border p-0">
          {group.recentActivity.map((row) => (
            <div key={row.id} className="flex flex-col gap-0.5 px-4 py-3">
              <span>
                <span className="font-medium">{row.staffName}</span> ·{' '}
                {actionWords(row.action, row.after)}
                {row.hotelName ? ` · ${row.hotelName}` : ''}
              </span>
              <span className="text-[12px] text-text-2">
                {dateTime(row.at)}
                {row.reason ? ` · ${row.reason}` : ''}
              </span>
            </div>
          ))}
        </Card>
      )}
      <Link to="/activity" className="self-start text-pri-ink hover:underline">
        See all Vento activity
      </Link>
    </Section>
  )
}

// --- Open support view --------------------------------------------------------------------------

function SupportDialog({
  open,
  group,
  hotels,
  onClose,
}: {
  open: boolean
  group: GroupDetail
  hotels: GroupHotel[]
  onClose: () => void
}) {
  const navigate = useNavigate()
  const [error, setError] = useState<string>()
  const start = useMutation({
    mutationFn: (input: { propertyId: string; reason: string }) =>
      api.support.open({ organizationId: group.id, ...input }),
    onSuccess: (view) => {
      void navigate({ to: '/support/$viewId', params: { viewId: view.id } })
    },
    onError: (failure) => setError(problemText(failure)),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const propertyId = String(form.get('hotel'))
    const reason = String(form.get('reason')).trim()
    if (reason.length < 3) return setError('Add a reason so the activity says why.')
    setError(undefined)
    start.mutate({ propertyId, reason })
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!start.isPending) onClose()
      }}
      title={`Open a read-only view of a ${group.name} hotel?`}
      description="For 60 minutes you see the hotel's Home, reservations, rooms, bills and settings. Guest phone, email and ID are masked, and nothing can be changed. The group's audit log shows that you opened it, and why."
      footer={
        <>
          <Button onClick={onClose} disabled={start.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="open-support" variant="primary" loading={start.isPending}>
            Open read-only view
          </Button>
        </>
      }
    >
      <form id="open-support" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {error}
          </p>
        ) : null}
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">Hotel</span>
          <select
            name="hotel"
            className="h-9 rounded-sm border border-border-strong bg-input px-2 text-text"
            defaultValue={hotels[0]?.id}
          >
            {hotels.map((hotel) => (
              <option key={hotel.id} value={hotel.id}>
                {hotel.name}
              </option>
            ))}
          </select>
        </label>
        <Field
          label="Reason"
          name="reason"
          hint={REASON_HINT}
          placeholder="Owner says Home shows the wrong arrivals"
          maxLength={500}
        />
      </form>
    </Dialog>
  )
}
