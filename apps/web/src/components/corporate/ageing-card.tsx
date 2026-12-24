// Ageing (design #10): one bar split by age and the four buckets under it, with what is past the
// account's terms; and the account's one Contact (name, phone, billing email, billing address).
import { type AccountDetail, AGEING_LABELS, dec, formatPhone, formatRateDate } from '@vento/shared'
import { Mail, MapPin, Phone, UserRound } from 'lucide-react'
import type { ReactNode } from 'react'
import { Card } from '@/components/ui/card'
import { MaskedValue, useReveal } from '@/components/ui/masked-value'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { ageingShares, naira } from './format'

const FILLS = ['bg-em-dot', 'bg-am-dot', 'bg-ro-dot', 'bg-ro'] as const
const KEYS = ['d0_30', 'd31_60', 'd61_90', 'd90'] as const

type Ageing = NonNullable<AccountDetail['figures']>['ageing']

export function AgeingCard({
  ageing,
  asOf,
  onStatement,
}: {
  ageing: Ageing
  asOf: string
  onStatement: (() => void) | undefined
}) {
  const shares = ageingShares(ageing)
  const past = dec(ageing.pastTerms).greaterThan(0)
  return (
    <Card className="flex flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3">
        <h2 className="text-[15px] font-semibold">Ageing</h2>
        {onStatement ? (
          <button
            type="button"
            onClick={onStatement}
            className="inline-flex min-h-11 items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
          >
            Statement
          </button>
        ) : null}
      </div>
      <div className="flex flex-col gap-3 px-5 py-4">
        <div
          className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-surface-3"
          role="img"
          aria-label={KEYS.map((key, i) => `${AGEING_LABELS[i]} ${naira(ageing[key])}`).join(', ')}
        >
          {shares.map((share, i) =>
            share > 0 ? (
              <span
                key={KEYS[i]}
                className={cn('h-full first:rounded-l-full last:rounded-r-full', FILLS[i])}
                style={{ width: `${share}%` }}
              />
            ) : null,
          )}
        </div>
        <dl className="num grid grid-cols-2 gap-x-4 gap-y-3 2xl:grid-cols-4">
          {KEYS.map((key, i) => {
            const late = i >= 2 && dec(ageing[key]).greaterThan(0)
            return (
              <div key={key} className="flex min-w-0 flex-col">
                <dt className="flex items-center gap-1.5 text-[11px] leading-4 font-semibold tracking-[0.05em] text-text-3 uppercase">
                  <span aria-hidden="true" className={cn('size-1.5 rounded-full', FILLS[i])} />
                  {AGEING_LABELS[i]}
                </dt>
                <dd className={cn('font-medium', late && 'text-ro')}>{naira(ageing[key])}</dd>
              </div>
            )
          })}
        </dl>
        <p className={cn('text-sm', past ? 'text-ro' : 'text-text-3')}>
          {past ? `${naira(ageing.pastTerms)} past terms` : 'Nothing past terms'}
          {dec(ageing.credit).greaterThan(0) ? ` · Unallocated ${naira(ageing.credit)}` : ''} · as
          of {formatRateDate(asOf)}
        </p>
      </div>
    </Card>
  )
}

export function ContactCard({ account }: { account: AccountDetail }) {
  // The phone is masked (privacy gaps); Show asks the API for it, which audits the look.
  const phone = useReveal(() => api.corporate.contact({ accountId: account.id }), account.version)
  const shown = phone.value?.phone ?? undefined
  const none =
    !account.contactName &&
    !account.maskedContactPhone &&
    !account.billingEmail &&
    !account.billingAddress
  return (
    <Card className="flex flex-col">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-[15px] font-semibold">Contact</h2>
      </div>
      {none ? (
        <p className="px-5 py-4 text-text-2">No contact yet. Add one with Edit.</p>
      ) : (
        <dl className="flex flex-col gap-2.5 px-5 py-4">
          <Line icon={<UserRound className="size-4" />} label="Contact name">
            {account.contactName}
          </Line>
          <Line icon={<Phone className="size-4" />} label="Contact phone">
            {shown ? (
              <a href={`tel:${shown}`} className="num hover:text-pri-ink">
                {formatPhone(shown)}
              </a>
            ) : account.maskedContactPhone ? (
              <MaskedValue
                masked={account.maskedContactPhone}
                canShow
                pending={phone.pending}
                onShow={phone.show}
                label="Show contact phone"
              />
            ) : null}
          </Line>
          <Line icon={<Mail className="size-4" />} label="Billing email">
            {account.billingEmail ? (
              <a href={`mailto:${account.billingEmail}`} className="break-all hover:text-pri-ink">
                {account.billingEmail}
              </a>
            ) : null}
          </Line>
          <Line icon={<MapPin className="size-4" />} label="Billing address">
            {account.billingAddress}
          </Line>
        </dl>
      )}
    </Card>
  )
}

function Line({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  if (!children) return null
  return (
    <div className="flex items-start gap-2.5">
      <dt className="mt-0.5 flex-none text-text-3">
        <span aria-hidden="true">{icon}</span>
        <span className="sr-only">{label}</span>
      </dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}
