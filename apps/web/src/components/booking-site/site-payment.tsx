// What the site asks a guest to pay (Stage 4 brick 2): at the hotel, a deposit (the first night or
// a percentage) or the whole stay. Deposit and Full need the owning company's Paystack, or pay by
// bank transfer to the hotel's account (decision 0055).
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type BookingSiteSettings,
  type ReserveSettings,
  SITE_HOLD_HELP,
  type SiteDepositRule,
  type SitePayment as SitePaymentKind,
  setSitePaymentInputSchema,
  transferHelp,
} from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { SiteReserve } from './site-reserve'
import { SiteTransfer, type TransferValues } from './site-transfer'

type Props = { settings: BookingSiteSettings; canWrite: boolean }

const SAVED: Record<SitePaymentKind, string> = {
  hotel: 'Guests pay at the hotel',
  deposit: 'The site asks for a deposit',
  full: 'The site asks for full payment',
}

export function SitePayment({ settings, canWrite }: Props) {
  const queryClient = useQueryClient()
  const [payment, setPayment] = useState<SitePaymentKind>(settings.payment)
  const [rule, setRule] = useState<SiteDepositRule>(settings.depositRule ?? 'first_night')
  const [percent, setPercent] = useState(
    settings.depositPercent ? String(Number(settings.depositPercent)) : '30',
  )
  const [transfer, setTransfer] = useState<TransferValues>({
    on: settings.transfer.on,
    accountId: settings.transfer.accountId ?? '',
    holdMinutes: settings.transfer.holdMinutes,
  })
  const [reserve, setReserve] = useState<ReserveSettings>(settings.reserve)
  const [error, setError] = useState<string | undefined>()
  const blocked = settings.paystackBlocked
  // Deposit and Full need a way to take the money: Paystack, else a transfer.
  const canAsk = !blocked || transfer.on
  const onTransfer = (patch: Partial<TransferValues>) => {
    setTransfer((now) => ({ ...now, ...patch }))
    if (patch.on === false && blocked) setPayment('hotel')
  }
  const save = useMutation(
    orpc.bookingSite.setPayment.mutationOptions({
      onSuccess: (saved) => {
        queryClient.setQueryData(
          orpc.bookingSite.get.queryKey({ input: { propertyId: saved.propertyId } }),
          saved,
        )
        toast.success(SAVED[saved.payment])
      },
      onError: (failure) => toast.error(problemMessage(failure)),
    }),
  )

  function input() {
    return {
      propertyId: settings.propertyId,
      payment,
      ...(payment === 'deposit' ? { depositRule: rule } : {}),
      ...(payment === 'deposit' && rule === 'percent' ? { depositPercent: percent } : {}),
      transferOn: transfer.on,
      transferAccountId: transfer.accountId || null,
      transferHoldMinutes: transfer.holdMinutes,
      ...reserve,
      // Busy dates need a payment to ask for.
      guaranteeDates: payment === 'hotel' ? [] : reserve.guaranteeDates,
    }
  }

  // Not a <form>: it sits inside the page's settings form, and Enter there saves those.
  function submit() {
    const parsed = setSitePaymentInputSchema.safeParse(input())
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message)
      return
    }
    setError(undefined)
    save.mutate(input())
  }

  return (
    <Card className="p-5">
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-md font-semibold">Payment</h2>
          <p className="text-sm text-text-2">
            What the site asks for when a guest books.{' '}
            {blocked && transfer.on
              ? transferHelp(transfer.holdMinutes)
              : settings.paystackOff
                ? ''
                : SITE_HOLD_HELP}
          </p>
        </div>
        <Segmented
          label="Guests pay"
          value={payment}
          disabled={!canWrite}
          hint={!blocked ? undefined : transfer.on ? 'Guests pay by bank transfer.' : blocked}
          options={[
            { value: 'hotel', label: 'At the hotel' },
            { value: 'deposit', label: 'Deposit', disabled: !canAsk },
            { value: 'full', label: 'Full payment', disabled: !canAsk },
          ]}
          onChange={setPayment}
        />
        {payment === 'deposit' ? (
          <div className="flex flex-wrap items-start gap-4">
            <Segmented
              label="Deposit"
              value={rule}
              disabled={!canWrite}
              options={[
                { value: 'first_night', label: 'First night' },
                { value: 'percent', label: 'A percentage' },
              ]}
              onChange={setRule}
            />
            {rule === 'percent' ? (
              <div className="w-32">
                <Field
                  label="Percent of the stay"
                  inputMode="numeric"
                  suffix="%"
                  value={percent}
                  readOnly={!canWrite}
                  error={error}
                  onChange={(event) => setPercent(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    // Enter saves this section, not the page's form around it.
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    submit()
                  }}
                />
              </div>
            ) : null}
          </div>
        ) : null}
        {error && !(payment === 'deposit' && rule === 'percent') ? (
          <p className="text-sm text-ro" role="alert">
            {error}
          </p>
        ) : null}
        <SiteTransfer
          transfer={settings.transfer}
          values={transfer}
          onChange={onTransfer}
          canWrite={canWrite}
          paystackUsable={!blocked}
          paystackOff={settings.paystackOff}
        />
        <SiteReserve
          values={reserve}
          onChange={(patch) => setReserve((now) => ({ ...now, ...patch }))}
          asksForMoney={payment !== 'hotel'}
          canWrite={canWrite}
        />
        <p className="text-sm text-text-2">
          {settings.paystackOff
            ? "Non-refundable rates aren't sold on the site."
            : 'Non-refundable rates are paid in full through Paystack, and only offered while it is connected.'}
        </p>
        <div className="flex justify-end">
          <Button
            size="lg"
            onClick={submit}
            className="max-lg:h-11"
            loading={save.isPending}
            disabled={!canWrite}
          >
            Save payment
          </Button>
        </div>
      </div>
    </Card>
  )
}
