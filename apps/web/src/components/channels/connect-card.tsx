// Connect a channel manager (spec flow 1): Channex with the property id and API key the Vento team
// gives (the key is sealed and never shown again), or Demo channels on local and test servers.
// Connect checks them with the provider, then the page shows the channels it reports.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  CHANNEL_PROVIDER_LABELS,
  type ChannelProviderKind,
  type ChannelSettings,
  connectChannelsSchema,
} from '@vento/shared'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { orpc } from '@/lib/api'
import { errorData, problemMessage } from '@/lib/errors'

type Props = { settings: ChannelSettings; canWrite: boolean; onDone?: () => void }

export function ConnectCard({ settings, canWrite, onDone }: Props) {
  const queryClient = useQueryClient()
  const previous = settings.connection
  const [provider, setProvider] = useState<ChannelProviderKind>(
    previous?.provider ?? (settings.demoAllowed ? 'demo' : 'channex'),
  )
  const [propertyId, setPropertyId] = useState(
    previous?.provider === 'channex' ? previous.providerPropertyId : '',
  )
  const [apiKey, setApiKey] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const connect = useMutation(
    orpc.channels.connect.mutationOptions({
      onSuccess: (saved) => {
        queryClient.setQueryData(
          orpc.channels.settings.queryKey({ input: { propertyId: saved.propertyId } }),
          saved,
        )
        void queryClient.invalidateQueries({ queryKey: orpc.channels.status.key() })
        setApiKey('')
        toast.success(
          `Connected to ${CHANNEL_PROVIDER_LABELS[saved.connection?.provider ?? provider]}`,
        )
        onDone?.()
      },
      onError: (error) => {
        const field = errorData(error).field
        if (field === 'providerPropertyId') {
          setErrors({ providerPropertyId: problemMessage(error) })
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
      provider,
      ...(provider === 'channex' ? { providerPropertyId: propertyId, apiKey } : {}),
    }
    const parsed = connectChannelsSchema.safeParse(input)
    if (!parsed.success) {
      const found: Record<string, string> = {}
      for (const issue of parsed.error.issues) found[String(issue.path[0])] ??= issue.message
      setErrors(found)
      return
    }
    setErrors({})
    connect.mutate(input)
  }

  const providers = (['channex', 'demo'] as const)
    .filter((kind) => kind === 'channex' || settings.demoAllowed)
    .map((value) => ({ value, label: CHANNEL_PROVIDER_LABELS[value] }))

  return (
    <Card className="flex flex-col gap-5 p-5">
      <div>
        <h2 className="text-md font-semibold">Connect a channel manager</h2>
        <p className="text-sm text-text-2">
          Vento sends availability, prices and restrictions to Booking.com, Expedia and Airbnb
          through it, within a minute of every change.
        </p>
        {previous && !previous.connected && previous.disconnectReason ? (
          <p className="mt-2 text-sm text-text-2">
            Disconnected
            {previous.disconnectedAt
              ? ` on ${new Date(previous.disconnectedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
              : ''}
            : “{previous.disconnectReason}”. The mapping is kept for when you reconnect.
          </p>
        ) : null}
      </div>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        {providers.length > 1 ? (
          <Segmented
            label="Provider"
            value={provider}
            options={providers}
            disabled={!canWrite}
            hint={
              provider === 'demo'
                ? 'Pretend channels for demos and tests. Nothing leaves Vento.'
                : undefined
            }
            onChange={setProvider}
          />
        ) : null}
        {provider === 'channex' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Channex property id"
              value={propertyId}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              maxLength={36}
              readOnly={!canWrite}
              error={errors.providerPropertyId}
              hint="From the Vento team."
              onChange={(event) => setPropertyId(event.currentTarget.value)}
            />
            <Field
              label="API key"
              type="password"
              value={apiKey}
              autoComplete="off"
              readOnly={!canWrite}
              error={errors.apiKey}
              hint={
                previous?.keyHint
                  ? `Saved key ${previous.keyHint}. Paste it again to reconnect.`
                  : 'Kept sealed. Nobody sees it again, not even you.'
              }
              onChange={(event) => setApiKey(event.currentTarget.value)}
            />
          </div>
        ) : null}
        <div>
          <Button
            type="submit"
            variant="primary"
            className="max-lg:h-11"
            loading={connect.isPending}
            disabled={!canWrite}
          >
            Connect
          </Button>
        </div>
      </form>
    </Card>
  )
}
