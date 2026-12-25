// Pay by bank transfer on the booking site (decision 0055): used while the owning company has no
// usable Paystack. Guests transfer to one of the company's naira accounts; the booking is held for
// the hotel's hold time, and staff with Take payment confirm each transfer from the bank account.
import { holdLengthWords, TRANSFER_HOLD_RULES, type TransferSettings } from '@vento/shared'
import { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { SelectField } from '@/components/ui/select-field'

export type TransferValues = { on: boolean; accountId: string; holdMinutes: number }

type Props = {
  transfer: TransferSettings
  values: TransferValues
  onChange: (patch: Partial<TransferValues>) => void
  canWrite: boolean
  // Paystack can take Deposit and Full payment, so transfers wait in reserve.
  paystackUsable: boolean
  // This server has no Paystack at all (decision 0056): never mentioned.
  paystackOff: boolean
}

export function SiteTransfer({
  transfer,
  values,
  onChange,
  canWrite,
  paystackUsable,
  paystackOff,
}: Props) {
  const id = useId()
  const guestAccount = transfer.accounts.find((a) => a.guestTransfer)
  const describedBy = [`${id}-help`, transfer.blocked ? `${id}-blocked` : null]
    .filter(Boolean)
    .join(' ')
  return (
    <section
      aria-labelledby={`${id}-h`}
      className="flex flex-col gap-3 border-t border-border pt-4"
    >
      <h3 id={`${id}-h`} className="font-semibold">
        Pay by bank transfer
      </h3>
      {paystackUsable ? (
        <p className="text-sm text-text-2">
          Paystack is connected, so guests pay through Paystack. Transfers are used only if Paystack
          is disconnected.
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        <label
          htmlFor={`${id}-on`}
          className="flex min-h-11 cursor-pointer items-center gap-2.5 font-medium lg:min-h-0"
        >
          <Checkbox
            id={`${id}-on`}
            checked={values.on}
            disabled={!canWrite || (Boolean(transfer.blocked) && !values.on)}
            aria-describedby={describedBy}
            onChange={(event) => onChange({ on: event.currentTarget.checked })}
          />
          Let guests pay by bank transfer
        </label>
        <p id={`${id}-help`} className="text-sm text-text-2">
          {paystackOff ? '' : "Used while Paystack isn't connected. "}Staff confirm each transfer
          after checking the bank account.
        </p>
        {transfer.blocked ? (
          <p id={`${id}-blocked`} className="text-sm font-medium text-am">
            {transfer.blocked}
          </p>
        ) : null}
      </div>
      {values.on ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Account guests transfer to"
            value={values.accountId}
            disabled={!canWrite}
            hint="Changing this emails the owners."
            options={[
              {
                value: '',
                label: guestAccount
                  ? `The hotel's guest transfer account · ${guestAccount.label}`
                  : "The hotel's guest transfer account",
              },
              ...transfer.accounts.map((a) => ({ value: a.id, label: a.label })),
            ]}
            onChange={(event) => onChange({ accountId: event.currentTarget.value })}
          />
          <SelectField
            label="Hold unpaid bookings for"
            value={String(values.holdMinutes)}
            disabled={!canWrite}
            options={TRANSFER_HOLD_RULES.holdChoices.map((minutes) => ({
              value: String(minutes),
              label: holdLengthWords(minutes),
            }))}
            onChange={(event) => onChange({ holdMinutes: Number(event.currentTarget.value) })}
          />
        </div>
      ) : null}
      {/* What guests see now: only while the saved account is still the one chosen. */}
      {values.on && transfer.shown && values.accountId === (transfer.accountId ?? '') ? (
        <p className="num text-sm text-text-2">Guests see {transfer.shown}</p>
      ) : null}
    </section>
  )
}
