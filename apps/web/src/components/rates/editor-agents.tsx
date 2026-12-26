// The travel agents a "Linked accounts and agents only" plan is offered to (Stage 4 brick 10, spec:
// stage-4-travel-agents, "Linking plans"). Shown under Who can book it once the plan is saved as
// such. Link travel agents opens a checklist of the group's active agencies; saving replaces the
// plan's set. Corporate accounts are still linked from the account.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MAX_PAGE_SIZE } from '@vento/shared'
import { Link2 } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { PageNote } from '@/components/shell/page-link'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { listNames } from './format'

type Named = { id: string; name: string }

export function agentsHint(agents: readonly Named[]): string {
  if (agents.length === 0) return 'Not linked to a travel agent.'
  return `Travel agents: ${listNames(agents.map((a) => a.name))}.`
}

export function EditorAgents(props: {
  planId: string
  planName: string
  linked: readonly Named[]
  canLink: boolean
}) {
  const online = useOnline()
  const [linked, setLinked] = useState(props.linked)
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-3">
      <p className="grow text-sm text-text-2">{agentsHint(linked)}</p>
      {props.canLink ? (
        <Button
          className="max-lg:h-11"
          disabled={!online}
          title={online ? undefined : 'Changes need a connection.'}
          onClick={() => setOpen(true)}
        >
          <Link2 className="size-4" aria-hidden="true" />
          Link travel agents
        </Button>
      ) : null}
      {open ? (
        <LinkDialog
          planId={props.planId}
          planName={props.planName}
          linked={linked}
          onClose={() => setOpen(false)}
          onSaved={setLinked}
        />
      ) : null}
    </div>
  )
}

function LinkDialog(props: {
  planId: string
  planName: string
  linked: readonly Named[]
  onClose: () => void
  onSaved: (agents: readonly Named[]) => void
}) {
  const id = useId()
  const client = useQueryClient()
  const [picked, setPicked] = useState(() => new Set(props.linked.map((a) => a.id)))
  const agents = useQuery(
    orpc.travelAgents.list.queryOptions({
      input: { segment: 'active', page: 1, pageSize: MAX_PAGE_SIZE },
    }),
  )
  const save = useMutation({
    mutationFn: () =>
      api.travelAgents.setPlanAgents({ ratePlanId: props.planId, agentIds: [...picked] }),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.travelAgents.key() })
      void client.invalidateQueries({ queryKey: orpc.ratePlans.key() })
      props.onSaved(saved.agents)
      toast.success('Travel agents saved')
      props.onClose()
    },
  })
  const toggle = (agentId: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current)
      if (on) next.add(agentId)
      else next.delete(agentId)
      return next
    })
  const rows = agents.data?.items ?? []
  return (
    <Dialog
      open
      onClose={() => (save.isPending ? undefined : props.onClose())}
      title={`Link travel agents to ${props.planName}`}
      description="Bookings for these agencies are offered this plan first. It stays off the booking site and channels."
      footer={
        <>
          <Button onClick={props.onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!agents.data}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
        </>
      }
    >
      {save.error ? (
        <p role="alert" className="mb-3 rounded-sm bg-ro-bg px-3 py-2 text-ro">
          {problemMessage(save.error)}
        </p>
      ) : null}
      {agents.isPending ? (
        <p className="text-text-3">Loading travel agents…</p>
      ) : agents.error ? (
        <p role="alert" className="text-ro">
          {problemMessage(agents.error)}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-text-2">
          No travel agents yet.{' '}
          <PageNote
            page="agents"
            text="Add them in Guests & sales › Travel agents, then link them here."
            ask="Ask sales to add them, then link them here."
            newTab
          />
        </p>
      ) : (
        <fieldset className="flex flex-col">
          <legend className="sr-only">Travel agents</legend>
          {rows.map((agent) => (
            <label
              key={agent.id}
              htmlFor={`${id}-${agent.id}`}
              className="flex min-h-11 cursor-pointer items-center gap-2.5 border-b border-border py-2 last:border-0"
            >
              <Checkbox
                id={`${id}-${agent.id}`}
                checked={picked.has(agent.id)}
                onChange={(event) => toggle(agent.id, event.target.checked)}
              />
              <span className="grow">{agent.name}</span>
            </label>
          ))}
        </fieldset>
      )}
    </Dialog>
  )
}
