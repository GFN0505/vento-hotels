// "Booking for a company?" (spec: "Booking with a corporate account"): pick one of the group's active
// corporate accounts by name or account number. Its plans at this hotel are listed first on Room &
// rate, and the stay is billed by its Pays for. Optional; never on a walk-in.
import { AccountPicker } from '@/components/corporate/account-picker'
import { type Draft, updateDraft } from './booking-draft'

export function StepCorporate({ draft, propertyId }: { draft: Draft; propertyId: string }) {
  const account = draft.corporate
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-2/60 p-3.5">
      <AccountPicker
        label="Corporate account"
        hint={
          account ? undefined : 'Booking for a company? Pick its account for its rates and billing.'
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
    </div>
  )
}
