// Rates & channels › Booking assistant (Stage 4 brick 8, spec: docs/specs/stage-4-booking-assistant.md,
// flow 1): two sample chats to read first, the switch, "What guests should know", the daily limit,
// and Recent answers. GMs, group admins and owners on a personal sign-in (assistant.setup), online
// only.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ASSISTANT_RULES,
  type AssistantSettings,
  type Property,
  saveAssistantInputSchema,
} from '@vento/shared'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { TextArea } from '@/components/booking-site/text-area'
import { NEEDS_CONNECTION } from '@/components/rates/format'
import { RatesHotel } from '@/components/rates/rates-hotel'
import { RatesSkeleton } from '@/components/rates/skeletons'
import { RatesLoadError } from '@/components/rates/states'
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
import { RecentAnswers } from './recent-answers'
import { SampleChats } from './sample-chats'

const TITLE = 'Booking assistant'
const DESCRIPTION =
  'Answers guests on WhatsApp and Instagram from your hotel’s facts and live prices, sends a booking link, and passes the chat to your team when it should.'

export function AssistantPage() {
  const me = useMe()
  if (!me.isPending && !me.can('assistant.setup')) {
    return <NoAccess what="the booking assistant" ask="Ask your GM if you need to change it." />
  }
  return (
    <RatesHotel title={TITLE} description={DESCRIPTION}>
      {(hotel) => <HotelAssistant hotel={hotel} />}
    </RatesHotel>
  )
}

function HotelAssistant({ hotel }: { hotel: Property }) {
  const settings = useQuery(orpc.assistant.get.queryOptions({ input: { propertyId: hotel.id } }))
  if (settings.isPending) return <RatesSkeleton title={TITLE} />
  if (settings.isError) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title={TITLE} />
        <RatesLoadError onRetry={() => void settings.refetch()} what="the booking assistant" />
      </div>
    )
  }
  return <AssistantForm key={settings.dataUpdatedAt} settings={settings.data} />
}

type Form = { on: boolean; whatToKnow: string; dailyCap: string; handOverAfterMinutes: string }

function AssistantForm({ settings }: { settings: AssistantSettings }) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const [form, setForm] = useState<Form>({
    on: settings.on,
    whatToKnow: settings.whatToKnow,
    dailyCap: String(settings.dailyCap),
    handOverAfterMinutes: String(settings.handOverAfterMinutes),
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }))

  const save = useMutation(
    orpc.assistant.save.mutationOptions({
      onSuccess: (saved) => {
        queryClient.setQueryData(
          orpc.assistant.get.queryKey({ input: { propertyId: saved.propertyId } }),
          saved,
        )
        toast.success(saved.on ? 'Booking assistant saved' : 'Booking assistant saved. It’s off.')
      },
      onError: (error) => {
        const code = errorCode(error)
        if (code === 'SITE_OFF' || code === 'ASSISTANT_NOT_AVAILABLE') {
          setErrors({ on: problemMessage(error) })
          return
        }
        toast.error(problemMessage(error))
      },
    }),
  )

  function submit(event: FormEvent) {
    event.preventDefault()
    const input = {
      propertyId: settings.propertyId,
      on: form.on,
      whatToKnow: form.whatToKnow,
      dailyCap: form.dailyCap,
      handOverAfterMinutes: form.handOverAfterMinutes,
    }
    const parsed = saveAssistantInputSchema.safeParse(input)
    if (!parsed.success) {
      const found: Record<string, string> = {}
      for (const issue of parsed.error.issues)
        found[String(issue.path[0] ?? 'form')] ??= issue.message
      setErrors(found)
      return
    }
    setErrors({})
    save.mutate(parsed.data)
  }

  // Why it can't be turned on here, if it can't.
  const blocked = !settings.available
    ? 'Not available on this server.'
    : !settings.siteOn
      ? 'Turn on the booking site first.'
      : null
  const canWrite = online
  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <PageHeader
          title={TITLE}
          badge={
            settings.on ? (
              <StatusBadge tone="emerald">On</StatusBadge>
            ) : (
              <StatusBadge>Off</StatusBadge>
            )
          }
          description={DESCRIPTION}
          actions={
            !online ? (
              <span className="self-center text-sm text-text-3">{NEEDS_CONNECTION}</span>
            ) : null
          }
        />

        <SampleChats hotelName={settings.hotelName} />

        <Card className="flex flex-col gap-5 p-5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="assistant-on" className="flex cursor-pointer items-start gap-3">
              <Checkbox
                id="assistant-on"
                className="mt-1"
                checked={form.on}
                disabled={!canWrite || (Boolean(blocked) && !form.on)}
                aria-describedby="assistant-on-message"
                onChange={(event) => set({ on: event.currentTarget.checked })}
              />
              <span className="flex flex-col">
                <span className="font-medium">Let the assistant answer guests</span>
                <span className="text-sm text-text-2">
                  It says it’s an assistant, never gives a discount, and hands over complaints,
                  groups, payment problems and anything it isn’t sure of. Off: chats wait for your
                  team.
                </span>
              </span>
            </label>
            <p
              id="assistant-on-message"
              className={errors.on || blocked ? 'text-sm text-ro' : 'sr-only'}
            >
              {errors.on ?? blocked ?? ''}
            </p>
          </div>

          <TextArea
            label="What guests should know"
            value={form.whatToKnow}
            max={ASSISTANT_RULES.whatToKnowMax}
            rows={6}
            readOnly={!canWrite}
            error={errors.whatToKnow}
            placeholder={
              'Parking: free, 40 cars, guarded at night.\nAirport pickup: ₦25,000 each way, book a day ahead.\nPool: 7am to 9pm.\nDirections: off Adeola Odeku, opposite the bank.'
            }
            hint="Parking, airport pickup, pool hours, directions. The assistant answers only from this and your hotel’s setup."
            onChange={(whatToKnow) => set({ whatToKnow })}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Daily limit"
              type="number"
              inputMode="numeric"
              min={1}
              max={ASSISTANT_RULES.dailyCapMax}
              value={form.dailyCap}
              readOnly={!canWrite}
              error={errors.dailyCap}
              hint={`Assistant messages a day. Then chats go to your team. Today: ${settings.usedToday}.`}
              onChange={(event) => set({ dailyCap: event.currentTarget.value })}
            />
            <Field
              label="Hand over after (minutes)"
              type="number"
              inputMode="numeric"
              min={1}
              max={ASSISTANT_RULES.handOverAfterMax}
              value={form.handOverAfterMinutes}
              // Only the assistant's own chats are handed over, so while it's off there's nothing to time.
              readOnly={!canWrite || !form.on}
              error={errors.handOverAfterMinutes}
              hint={
                form.on
                  ? `A guest message with no answer after ${form.handOverAfterMinutes || ASSISTANT_RULES.handOverAfterDefault} minutes goes to your team.`
                  : 'Turn the assistant on to change this. While it’s off, every chat is with your team.'
              }
              onChange={(event) => set({ handOverAfterMinutes: event.currentTarget.value })}
            />
          </div>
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
      </form>

      <RecentAnswers propertyId={settings.propertyId} />
    </div>
  )
}
