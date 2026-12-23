// Done (design #15, NightAuditAfter; spec step 13): "Business date is now 26 Nov 2026", what was
// posted and by whom, the day's figures from the frozen day close (Occupancy, ADR, RevPAR, Revenue,
// Payments), Print summary and Back to front desk.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { addDays, formatRateDate, type NightAuditRun, ROOM_FIGURES } from '@vento/shared'
import { Banknote, BedDouble, CircleCheck, Coins, Percent, TrendingUp } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { StatTile } from '@/components/ui/stat-tile'
import { orpc } from '@/lib/api'
import { PrintButton } from './closes'
import { naira } from './model'
import { paymentsOf, postedLine } from './run-model'

type Props = { run: NightAuditRun; timeZone: string; online: boolean }

export function DoneView({ run, timeZone, online }: Props) {
  const close = useQuery({
    ...orpc.nightAudit.closes.get.queryOptions({ input: { id: run.dayCloseId ?? '' } }),
    enabled: Boolean(run.dayCloseId),
  })
  const f = close.data?.figures
  const payments = f ? paymentsOf(f) : undefined
  return (
    <div className="flex flex-col gap-5 xl:col-span-2">
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <span className="grid size-11 flex-none place-items-center rounded-full bg-em-bg text-em">
          <CircleCheck className="size-6" aria-hidden="true" />
        </span>
        <div className="flex min-w-0 grow flex-col gap-0.5" role="status">
          <h2 className="text-lg font-semibold">
            Business date is now {formatRateDate(addDays(run.businessDate, 1))}
          </h2>
          <p className="num break-words text-text-2">{postedLine(run, f, timeZone)}</p>
        </div>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <StatTile
          icon={Percent}
          label="Occupancy"
          value={f ? `${f.rooms.occupancyPercent}%` : undefined}
          context={f ? `${f.rooms.occupied} of ${f.rooms.available} available` : undefined}
        />
        <StatTile
          icon={BedDouble}
          label={ROOM_FIGURES.adr.name}
          tone="blue"
          value={f ? naira(f.rooms.adr) : undefined}
          context={`${ROOM_FIGURES.adr.code} · per room sold`}
        />
        <StatTile
          icon={TrendingUp}
          label={ROOM_FIGURES.revpar.name}
          tone="emerald"
          value={f ? naira(f.rooms.revpar) : undefined}
          context={`${ROOM_FIGURES.revpar.code} · per room available`}
        />
        <StatTile
          icon={Coins}
          label="Revenue"
          tone="amber"
          value={f ? naira(f.revenueNet) : undefined}
          context="Before taxes"
        />
        <StatTile
          icon={Banknote}
          label="Payments"
          tone="slate"
          value={payments ? naira(payments.total) : undefined}
          context={payments?.split.length ? payments.split.join(' · ') : 'None taken'}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {run.dayCloseId ? <PrintButton id={run.dayCloseId} online={online} /> : null}
        <Link
          to="/front-desk"
          className="inline-flex h-11 items-center rounded-sm border border-pri bg-pri px-4 font-medium text-white hover:bg-pri-hover lg:h-9"
        >
          Back to front desk
        </Link>
      </div>
    </div>
  )
}
