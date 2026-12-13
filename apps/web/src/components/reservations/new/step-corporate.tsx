// "Booking for a company?" (spec: "Booking with a corporate account"): pick one of the group's active
// corporate accounts by name or account number. Its plans at this hotel are listed first on Room &
// rate, and the stay is billed by its Pays for. Beside it, "Booking for a travel agent?" (Stage 4
// brick 10): the agency's linked plans first, source Travel agent and its reference. A booking has
// one or the other, so picking one hides the other. Optional; never on a walk-in.

import { AccountPicker } from '@/components/corporate/account-picker'
import { CORPORATE_READ } from '@/components/corporate/permissions'
import { AgentPicker } from '@/components/travel-agents/agent-picker'
import { Field } from '@/components/ui/field'
import { useMe } from '@/lib/me'
import { type Draft, updateDraft } from './booking-draft'

export function StepCorporate({ draft, propertyId }: { draft: Draft; propertyId: string }) {
  const me = useMe()
  const account = draft.corporate
  const agent = draft.agent
  const agents = CORPORATE_READ.some((p) => me.can(p)) && me.has('guests_sales')
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-2/60 p-3.5">
      {agent ? null : (
        <AccountPicker
          label="Corporate account"
          hint={
            account
              ? undefined
              : 'Booking for a company? Pick its account for its rates and billing.'
          }
          propertyId={propertyId}
          disabled={!propertyId}
          value={
            account
              ? { id: account.id, number: account.number, name: account.name, item: account }
              : undefined
          }
          onChange={(picked) =>
            updateDraft({
              corporate: picked?.item,
              // Its plans differ: the plan chosen may not be on offer any more.
              ratePlanId: undefined,
              discount: undefined,
            })
          }
        />
      )}
      {account || !agents ? null : (
        <>
          <AgentPicker
            propertyId={propertyId}
            disabled={!propertyId}
            value={agent}
            hint={agent ? undefined : 'Booking for a travel agency? Pick it for its rates.'}
            onChange={(picked) =>
              updateDraft({
                agent: picked,
                agentReference: picked ? draft.agentReference : undefined,
                ratePlanId: undefined,
                discount: undefined,
              })
            }
          />
          {agent ? (
            <Field
              label="Agent's reference"
              name="agentReference"
              value={draft.agentReference ?? ''}
              maxLength={40}
              autoComplete="off"
              hint="Optional. The agency's own booking number, e.g. SKY-55821"
              onChange={(event) => updateDraft({ agentReference: event.target.value })}
              className="num max-lg:h-11"
            />
          ) : null}
        </>
      )}
    </div>
  )
}
