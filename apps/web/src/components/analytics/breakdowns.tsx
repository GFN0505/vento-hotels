// Revenue by department and Revenue by channel (spec: stage-6-analytics): bar lists whose bars are
// each line's share, with the amount, the share and the change. Departments add up to Revenue
// (Corrections included when not ₦0.00); channels to room revenue, with room nights and ADR. Labels
// come from the server. Past figures have no channels: a note line says where channels start.
import type { AnalyticsOverview } from '@vento/shared'
import { change, compactNaira, count, fullNaira, share, wholeNaira } from './model'
import { Bone, ChangeMark, Section } from './states'

type Line = {
  key: string
  label: string
  amount: string
  share: string | null
  compared: string | null
  detail?: string | undefined
}

export function Breakdowns({ data }: { data: AnalyticsOverview | undefined }) {
  const departments: Line[] | undefined = data?.departments
  const channels: Line[] | undefined = data?.channels.map((c) => ({
    key: c.key,
    label: c.label,
    amount: c.roomRevenue,
    share: c.share,
    compared: c.compared,
    detail: `${count(c.nights)} ${c.nights === 1 ? 'night' : 'nights'}${c.adr ? ` · average price ${wholeNaira(c.adr)}` : ''}`,
  }))
  return (
    <div className="an-pair">
      <Section id="an-departments" title="Revenue by department">
        <Bars lines={departments} data={data} empty="No revenue in this period." />
      </Section>
      <Section
        id="an-channels"
        title="Revenue by channel"
        hint="Room revenue by where the booking came from"
      >
        <Bars lines={channels} data={data} empty="No room revenue in this period." />
        {data?.channelsNote ? <p className="an-quiet an-note-line">{data.channelsNote}</p> : null}
      </Section>
    </div>
  )
}

function Bars({
  lines,
  data,
  empty,
}: {
  lines: Line[] | undefined
  data: AnalyticsOverview | undefined
  empty: string
}) {
  if (!lines || !data) {
    return (
      <div className="an-rows-bone" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <Bone key={i} width="100%" height={30} />
        ))}
      </div>
    )
  }
  if (lines.length === 0) return <p className="an-quiet">{empty}</p>
  return (
    <ul className="an-bars">
      {lines.map((line) => {
        // Drawing only: a negative line (Corrections) has no bar.
        const width = line.share === null ? 0 : Math.max(0, Math.min(100, Number(line.share)))
        return (
          <li key={line.key}>
            <span className="an-bar-label">
              {line.label}
              {line.detail ? <span className="an-faint num">{line.detail}</span> : null}
            </span>
            <span className="an-bar-figures num">
              <span aria-hidden="true">{compactNaira(line.amount)}</span>
              <span className="sr-only">{fullNaira(line.amount)}</span>
              <span className="an-faint">{line.share === null ? '' : share(line.share)}</span>
              <ChangeMark change={change(line.amount, line.compared, 'money', data.comparison)} />
            </span>
            <span className="an-bar" aria-hidden="true">
              <span style={{ width: `${width}%` }} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}
