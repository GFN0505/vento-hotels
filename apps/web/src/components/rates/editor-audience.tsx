// "Who can book it" and, behind More options, whether the prices include taxes and service charge
// (on by default, decision 0032: every price is labelled "incl. taxes and service charge"). More
// options opens by itself on a plan priced before taxes, so the exception is never hidden.
import { ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Segmented } from '@/components/ui/segmented'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { EditorAgents } from './editor-agents'
import { EditorCard } from './editor-card'
import { listNames } from './format'
import type { PlanFormState } from './use-plan-form'

// Which corporate accounts a linked-only plan is offered to (brick 12). Accounts are linked from the
// account (Corporate accounts › Add a rate); travel agents from here (Stage 4 brick 10).
export function linkedHint(accounts: readonly string[] | undefined): string {
  if (!accounts?.length)
    return 'Offered only to the accounts and agents it is linked to. No corporate account yet: link one from Corporate accounts.'
  return `Offered only to the accounts and agents it is linked to. Corporate accounts: ${listNames(accounts)}.`
}

export function EditorAudience({ state, readOnly }: { state: PlanFormState; readOnly: boolean }) {
  const { form } = state
  const me = useMe()
  const base = state.base
  // Linking needs the plan saved as linked-only; agents are a Guests & sales feature.
  const agents =
    base &&
    base.bookableBy === 'corporate_only' &&
    form.bookableBy === 'corporate_only' &&
    me.has('guests_sales')
  const [more, setMore] = useState(!form.pricesIncludeTaxes)
  const id = useId()
  return (
    <EditorCard title="Who can book it">
      <Segmented
        label="Who can book it"
        hideLabel
        value={form.bookableBy}
        disabled={readOnly}
        hint={
          form.bookableBy === 'corporate_only'
            ? linkedHint(state.base?.linkedAccounts)
            : 'Offered on every new booking.'
        }
        options={[
          { value: 'anyone', label: 'Anyone' },
          { value: 'corporate_only', label: 'Linked accounts and agents only' },
        ]}
        onChange={(bookableBy) => state.set({ bookableBy })}
      />
      {agents ? (
        <EditorAgents
          planId={base.id}
          planName={base.name}
          linked={base.linkedAgents}
          canLink={me.can('corporate.manage') && !base.archivedAt}
        />
      ) : null}
      <div className="border-t border-border pt-3">
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore((value) => !value)}
          className="inline-flex min-h-11 items-center gap-1.5 font-medium text-text-2 hover:text-text lg:min-h-8"
        >
          <ChevronDown
            className={cn('size-4 transition-transform', more && 'rotate-180')}
            aria-hidden="true"
          />
          More options
        </button>
        {more ? (
          <label htmlFor={`${id}-taxes`} className="mt-2 flex items-start gap-2.5">
            <Checkbox
              id={`${id}-taxes`}
              className="mt-0.5"
              checked={form.pricesIncludeTaxes}
              disabled={readOnly}
              onChange={(event) => state.set({ pricesIncludeTaxes: event.target.checked })}
            />
            <span>
              Prices include taxes and service charge
              <span className="block text-sm text-text-3">
                On: the price is what the guest pays, with VAT, consumption tax and service charge
                inside it. Off: they're added on top.
              </span>
            </span>
          </label>
        ) : null}
      </div>
    </EditorCard>
  )
}
