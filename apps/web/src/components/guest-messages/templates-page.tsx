// Guests › Messages › Templates (Stage 4 brick 3, spec: docs/specs/stage-4-guest-messages.md, flows
// 1–2; designs MsgTemplates, MsgTemplatesDark): what isn't set up yet, the three messages' cards and
// the Channels card. GMs, group admins and owners (guest_messages.setup), online only.
import { useQuery } from '@tanstack/react-query'
import type { Property } from '@vento/shared'
import { Info } from 'lucide-react'
import { FormSkeleton, LoadError } from '@/components/settings/load-states'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { useOnline } from '@/offline/connection'
import { ChannelsCard } from './channels-card'
import { MessagesHotel, MessagesOffline } from './messages-hotel'
import { TemplateCard } from './template-card'

const TITLE = 'Message templates'
const DESCRIPTION =
  'What guests get on WhatsApp, SMS and email: the confirmation, a reminder before arrival and a review request.'

export function TemplatesPage() {
  return (
    <MessagesHotel
      title={TITLE}
      description={DESCRIPTION}
      allowed={(me) => me.can('guest_messages.setup')}
      noAccess={{ what: 'message templates', ask: 'Ask your GM if you need to change them.' }}
    >
      {(hotel) => <HotelTemplates hotel={hotel} />}
    </MessagesHotel>
  )
}

function HotelTemplates({ hotel }: { hotel: Property }) {
  const online = useOnline()
  const settings = useQuery(
    orpc.guestMessages.settings.queryOptions({ input: { propertyId: hotel.id } }),
  )
  if (settings.isPending) return <FormSkeleton />
  if (settings.isError) {
    return (
      <div className="flex flex-col gap-5">
        <MessagesOffline />
        <PageHeader title={TITLE} />
        <LoadError onRetry={() => void settings.refetch()} retrying={settings.isFetching} />
      </div>
    )
  }
  const data = settings.data
  return (
    <div className="flex flex-col gap-5">
      <MessagesOffline />
      <PageHeader title={TITLE} description={DESCRIPTION} />
      {data.missing.length > 0 ? (
        <section
          aria-label="Not set up yet"
          className="flex items-start gap-2.5 rounded-lg border border-border bg-bl-bg px-4 py-3 text-bl"
        >
          <Info className="mt-0.5 size-4 flex-none" aria-hidden="true" />
          <ul className="flex flex-col gap-0.5">
            {data.missing.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="grid gap-5 xl:grid-cols-2">
        {data.templates.map((template) => (
          <TemplateCard
            key={template.kind}
            propertyId={data.propertyId}
            template={template}
            canWrite={online}
          />
        ))}
        <ChannelsCard settings={data} canWrite={online} />
      </div>
    </div>
  )
}
