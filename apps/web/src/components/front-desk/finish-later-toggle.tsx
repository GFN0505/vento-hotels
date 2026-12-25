// "Finish details later" on check-in and walk-in (paper-first): the guest fills a blank card while
// the desk checks them in with the name and phone, the room and the stay covered. The rest of the
// card and the ID photo are typed in later with Finish registration; until then the stay shows
// "Registration not finished". The payment rule is unchanged, so the hint says so.
import { Checkbox } from '@/components/ui/checkbox'

export const FINISH_LATER_HINT =
  'Only the name and phone now. Type the rest of the paper card and the ID photo in later. The stay must still be covered.'

export function FinishLaterToggle({
  idPrefix,
  checked,
  blocked,
  onChange,
}: {
  idPrefix: string
  checked: boolean
  // Why it can't be used here (no phone on the guest), shown under it.
  blocked?: string | undefined
  onChange: (on: boolean) => void
}) {
  const id = `${idPrefix}-finish-later`
  return (
    <div className="flex items-start gap-2 rounded-sm border border-border bg-surface-2/60 px-3 py-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={Boolean(blocked) && !checked}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-3.5 lg:mt-1"
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <label htmlFor={id} className="flex min-h-11 items-center font-medium lg:min-h-6">
          Finish details later
        </label>
        <span id={`${id}-hint`} className="text-sm text-text-2">
          {blocked && !checked ? blocked : FINISH_LATER_HINT}
        </span>
      </span>
    </div>
  )
}
