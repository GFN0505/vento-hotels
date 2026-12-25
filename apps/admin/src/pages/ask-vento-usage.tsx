// Ask Vento usage (spec: stage-6-vento-admin.md, "Ask Vento usage"): questions, outcomes, tokens and
// an estimated cost per group and across all of them, and on a group's own page the days someone
// reached the daily limit and the busiest people. Read only, and counts only: no question text.

import { Empty, LoadError, Loading, PageTitle, Table, td, th } from '@admin/components/page'
import { orpc } from '@admin/lib/api'
import { day, naira } from '@admin/lib/format'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import {
  USAGE_PERIODS,
  type UsagePeriod,
  type UsageTotals,
  type usageRangeSchema,
} from '@vento/shared/admin'
import {
  ArrowLeft,
  Ban,
  CalendarX2,
  Coins,
  type LucideIcon,
  MessageCircleQuestion,
  Sparkles,
} from 'lucide-react'
import type { ReactNode } from 'react'
import type { z } from 'zod'
import { Pagination } from '@/components/ui/pagination'
import { Segmented } from '@/components/ui/segmented'

type Range = z.infer<typeof usageRangeSchema>

const PERIOD_LABELS: Record<UsagePeriod, string> = {
  today: 'Today',
  '7d': '7 days',
  '30d': '30 days',
  month: 'This month',
}
const PERIOD_OPTIONS = USAGE_PERIODS.map((value) => ({ value, label: PERIOD_LABELS[value] }))

const count = (n: number) => n.toLocaleString('en-NG')
const dollars = (amount: string) => `$${amount}`
const percent = (part: number, whole: number) =>
  whole === 0 ? '—' : `${Math.round((part / whole) * 100)}%`

function rangeWords(range: Range) {
  return range.from === range.to ? day(range.from) : `${day(range.from)} to ${day(range.to)}`
}

function Period({ value, onChange }: { value: UsagePeriod; onChange: (p: UsagePeriod) => void }) {
  return (
    <Segmented
      label="Period"
      hideLabel
      value={value}
      options={PERIOD_OPTIONS}
      onChange={onChange}
    />
  )
}

function Figure({
  icon: Icon,
  label,
  value,
  context,
}: {
  icon: LucideIcon
  label: string
  value: ReactNode
  context?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-4 shadow-card">
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 flex-none place-items-center rounded-lg bg-pri-soft text-pri-ink">
          <Icon className="size-4" aria-hidden="true" strokeWidth={1.9} />
        </span>
        <span className="text-sm font-medium text-text-2">{label}</span>
      </div>
      <span className="num text-[24px] leading-none font-semibold tracking-[-0.02em]">{value}</span>
      {context ? <span className="text-[13px] text-text-2">{context}</span> : null}
    </div>
  )
}

function costValue(totals: UsageTotals) {
  return totals.costUsd === null ? 'No price set' : dollars(totals.costUsd)
}
function costContext(totals: UsageTotals) {
  if (totals.costUsd === null) return 'A model used has no price in the settings'
  return totals.costNgn === null ? 'No naira rate set' : `About ${naira(totals.costNgn)}`
}

// Four tiles. On a group's page the limit tile takes the place of "Not answered", whose split
// moves under Questions.
function Figures({ totals, extra }: { totals: UsageTotals; extra?: ReactNode }) {
  const outcomes = `${count(totals.cantAnswer)} couldn’t answer · ${count(totals.refused)} refused · ${count(totals.failed)} failed`
  return (
    <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Figure
        icon={MessageCircleQuestion}
        label="Questions"
        value={count(totals.questions)}
        context={
          extra
            ? `${count(totals.answered)} answered · ${outcomes}`
            : `${percent(totals.answered, totals.questions)} answered`
        }
      />
      {extra ? null : (
        <Figure
          icon={Ban}
          label="Not answered"
          value={count(totals.cantAnswer + totals.refused + totals.failed)}
          context={outcomes}
        />
      )}
      <Figure
        icon={Sparkles}
        label="Tokens"
        value={count(totals.inputTokens + totals.outputTokens)}
        context={`${count(totals.inputTokens)} in · ${count(totals.outputTokens)} out`}
      />
      <Figure
        icon={Coins}
        label="Estimated cost"
        value={costValue(totals)}
        context={costContext(totals)}
      />
      {extra}
    </div>
  )
}

// "claude-haiku-5-5" → "Haiku 5.5".
function modelName(model: string) {
  const match = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(model)
  if (!match) return model
  const [, family = '', major, minor] = match
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}.${minor}`
}

// What the estimate rests on, under every cost.
function CostNote({ range }: { range: Range }) {
  const checked = range.prices[0]?.checkedOn
  return (
    <p className="mt-4 text-[13px] text-text-3">
      Estimated cost at Anthropic’s list price for each model per million tokens (
      {range.prices
        .map((p) => `${modelName(p.model)} $${p.inputPerMillion} in, $${p.outputPerMillion} out`)
        .join('; ')}
      ){checked ? `, checked ${day(checked)}` : ''}. Every input token is counted at the base price.{' '}
      {range.usdNgnRate
        ? `Naira at ₦${Number(range.usdNgnRate).toLocaleString('en-NG')} per $1, from the ADMIN_USD_NGN_RATE setting.`
        : 'Set ADMIN_USD_NGN_RATE on the server to see naira.'}{' '}
      Questions are never shown here, only counts.
    </p>
  )
}

// --- All groups ----------------------------------------------------------------------------------

const listRoute = getRouteApi('/staff/ask-vento')

export function AskVentoUsagePage() {
  const { period = '7d', page = 1 } = listRoute.useSearch()
  const navigate = useNavigate({ from: '/ask-vento' })
  const usage = useQuery(orpc.askVentoUsage.list.queryOptions({ input: { period, page } }))
  return (
    <>
      <PageTitle
        title="Ask Vento usage"
        description={
          usage.data
            ? `${rangeWords(usage.data.range)} · Lagos days`
            : 'Questions, tokens and estimated cost per group.'
        }
        actions={
          <Period value={period} onChange={(next) => void navigate({ search: { period: next } })} />
        }
      />
      {usage.isPending ? (
        <Loading />
      ) : usage.isError ? (
        <LoadError error={usage.error} onRetry={() => void usage.refetch()} />
      ) : usage.data.items.length === 0 ? (
        <Empty icon={MessageCircleQuestion} title="No questions in this period">
          Groups appear here once someone asks Ask Vento a question.
        </Empty>
      ) : (
        <>
          <Figures totals={usage.data.allGroups} />
          <Table label="Ask Vento usage by group">
            <thead>
              <tr>
                <th className={th}>Group</th>
                <th className={`${th} text-right`}>Questions</th>
                <th className={`${th} text-right`}>Answered</th>
                <th className={`${th} text-right`}>Couldn’t answer</th>
                <th className={`${th} text-right`}>Refused</th>
                <th className={`${th} text-right`}>Failed</th>
                <th className={`${th} text-right`}>Tokens in</th>
                <th className={`${th} text-right`}>Tokens out</th>
                <th className={`${th} text-right`}>Est. cost</th>
              </tr>
            </thead>
            <tbody>
              {usage.data.items.map((row) => (
                <tr key={row.organizationId} className="hover:bg-surface-2">
                  <td className={`${td} min-w-[160px]`}>
                    <Link
                      to="/groups/$groupId/ask-vento"
                      params={{ groupId: row.organizationId }}
                      search={{ period }}
                      className="font-medium text-pri-ink hover:underline"
                    >
                      {row.groupName}
                    </Link>
                  </td>
                  <UsageCells totals={row} />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-surface-2 font-semibold">
                <td className={`${td} border-t border-border`}>All groups</td>
                <UsageCells totals={usage.data.allGroups} footer />
              </tr>
            </tfoot>
          </Table>
          <div className="mt-4">
            <Pagination
              page={usage.data.page}
              pageSize={usage.data.pageSize}
              total={usage.data.total}
              onPage={(next) => void navigate({ search: (prev) => ({ ...prev, page: next }) })}
            />
          </div>
          <CostNote range={usage.data.range} />
        </>
      )}
    </>
  )
}

function UsageCells({ totals, footer }: { totals: UsageTotals; footer?: boolean }) {
  const cell = `${td} num text-right${footer ? ' border-t border-border' : ''}`
  return (
    <>
      <td className={cell}>{count(totals.questions)}</td>
      <td className={cell}>{count(totals.answered)}</td>
      <td className={cell}>{count(totals.cantAnswer)}</td>
      <td className={cell}>{count(totals.refused)}</td>
      <td className={cell}>{count(totals.failed)}</td>
      <td className={cell}>{count(totals.inputTokens)}</td>
      <td className={cell}>{count(totals.outputTokens)}</td>
      <td className={`${cell} whitespace-nowrap`}>
        {totals.costUsd === null ? '—' : dollars(totals.costUsd)}
        {totals.costNgn ? (
          <div className="text-[12px] font-normal text-text-3">{naira(totals.costNgn)}</div>
        ) : null}
      </td>
    </>
  )
}

// --- One group -----------------------------------------------------------------------------------

const groupRoute = getRouteApi('/staff/groups/$groupId/ask-vento')

export function GroupAskVentoUsagePage() {
  const { groupId } = groupRoute.useParams()
  const { period = '7d', page = 1 } = groupRoute.useSearch()
  const navigate = useNavigate({ from: '/groups/$groupId/ask-vento' })
  const usage = useQuery(
    orpc.askVentoUsage.group.queryOptions({ input: { organizationId: groupId, period, page } }),
  )
  return (
    <>
      <Link
        to="/groups/$groupId"
        params={{ groupId }}
        className="mb-3 inline-flex items-center gap-1 text-text-2 hover:text-text"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {usage.data?.groupName ?? 'Group'}
      </Link>
      <PageTitle
        title={usage.data ? `Ask Vento usage · ${usage.data.groupName}` : 'Ask Vento usage'}
        description={usage.data ? `${rangeWords(usage.data.range)} · Lagos days` : undefined}
        actions={
          <Period value={period} onChange={(next) => void navigate({ search: { period: next } })} />
        }
      />
      {usage.isPending ? (
        <Loading />
      ) : usage.isError ? (
        <LoadError error={usage.error} onRetry={() => void usage.refetch()} />
      ) : (
        <>
          <Figures
            totals={usage.data.totals}
            extra={
              <Figure
                icon={CalendarX2}
                label="Days the limit was reached"
                value={count(usage.data.capHitDays)}
                context={`At today’s limit of ${usage.data.dailyLimit} questions a person a day`}
              />
            }
          />
          <h2 className="mb-3 text-[16px] font-semibold">Busiest people</h2>
          {usage.data.people.items.length === 0 ? (
            <Empty icon={MessageCircleQuestion} title="No questions in this period">
              {`Nobody in this group asked Ask Vento anything in ${rangeWords(usage.data.range)}.`}
            </Empty>
          ) : (
            <>
              <Table label="Busiest people">
                <thead>
                  <tr>
                    <th className={th}>Person</th>
                    <th className={`${th} text-right`}>Questions</th>
                    <th className={`${th} text-right`}>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.data.people.items.map((person) => (
                    <tr key={person.memberId}>
                      <td className={td}>{person.name}</td>
                      <td className={`${td} num text-right`}>{count(person.questions)}</td>
                      <td className={`${td} num text-right`}>
                        {percent(person.questions, usage.data.totals.questions)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div className="mt-4">
                <Pagination
                  page={usage.data.people.page}
                  pageSize={usage.data.people.pageSize}
                  total={usage.data.people.total}
                  onPage={(next) => void navigate({ search: (prev) => ({ ...prev, page: next }) })}
                />
              </div>
            </>
          )}
          <CostNote range={usage.data.range} />
        </>
      )}
    </>
  )
}
