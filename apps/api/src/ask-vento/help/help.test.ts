// Ask Vento's "what's switched on" line and its help (brick 1f), without the database: the
// context lists only this group's switches and what this person's role opens; help finds the right
// articles by keywords, gives steps only from articles the person may use (a front desk clerk never
// gets payroll), links their pages, and the scripted model answers availability from the context
// alone. The tool list stays within the strict-tool limit.
import { readdir } from 'node:fs/promises'
import {
  ASK_VENTO_NO_HELP,
  ASK_VENTO_PAGES,
  DEFAULT_MATRIX,
  FEATURE_KEYS,
  type Feature,
  type MemberRole,
  PERMISSION_KEYS,
  type Permission,
  type PermissionRule,
} from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { Database } from '../../db/client.ts'
import type { Hotel } from '../../finance/context.ts'
import { MAX_STRICT_TOOLS } from '../../integrations/ask-vento/anthropic.ts'
import { MockAskVentoModel } from '../../integrations/ask-vento/mock.ts'
import type { Access } from '../../tenancy/access.ts'
import { AREAS } from '../areas.ts'
import { contextOf, ventoLines } from '../prompt.ts'
import type { ToolContext } from '../tool-context.ts'
import { ASK_VENTO_TOOLS, type ToolState, toolHandler } from '../tools.ts'
import { HELP_DIR, helpArticles, parseArticle } from './articles.ts'
import { HELP_CATALOG } from './catalog.ts'
import { indexArticles, searchHelp, stepsOf } from './search.ts'
import { ventoHelp } from './tool.ts'

function accessOf(role: MemberRole, features: readonly Feature[] = FEATURE_KEYS): Access {
  const defaults = DEFAULT_MATRIX[role] as Partial<Record<Permission, PermissionRule>>
  return {
    organizationId: 'org',
    userId: 'user',
    userName: 'Tester',
    memberId: 'member',
    role,
    allProperties: true,
    propertyIds: [],
    rules: Object.fromEntries(
      PERMISSION_KEYS.map((key) => [key, defaults[key] ?? { allowed: false, limit: null }]),
    ) as Record<Permission, PermissionRule>,
    features: [...features],
    deviceId: null,
  }
}

const HOTEL: Hotel = {
  id: '0193f000-0000-7000-8000-000000000001',
  name: 'Kora Victoria Island',
  stateCode: 'LA',
  businessDate: '2026-12-10',
  live: true,
  archived: false,
  timeZone: 'Africa/Lagos',
  entityId: '0193f000-0000-7000-8000-000000000002',
  entityName: 'Kora Hospitality Ltd',
  pendingEntityId: null,
  pendingEntityFrom: null,
}
// Help reads no database; nothing else is called here.
const ctxOf = (access: Access): ToolContext => ({
  db: {} as Database,
  access,
  visible: [HOTEL],
  inView: HOTEL,
  today: '2026-12-10',
})

type HelpOutput = {
  articles: { title: string; helpSection: string; page: string | null; steps: string }[]
  note?: string
  notForThisPerson?: { title: string; why: string }[]
}
const help = async (access: Access, query: string) => {
  const result = await ventoHelp(ctxOf(access), { query })
  return { ...result, output: result.output as HelpOutput }
}

const owner = accessOf('owner')
const desk = accessOf('front_desk')

describe('what is switched on', () => {
  it('lists the group’s switches in plain names, and what the role opens', () => {
    const lines = ventoLines(accessOf('owner', ['front_desk', 'hr_payroll', 'analytics']))
    expect(lines).toContain(
      'Switched on for this group: Reservations & front desk, HR & payroll, Executive analytics.',
    )
    expect(lines).toMatch(/Not switched on: .*Rosters & attendance/)
    expect(lines).toMatch(/This person can open: Reservations, .*Employees, Analytics, Leakage;/)
    expect(lines).not.toMatch(/can open: .*Roster\b/)
    expect(lines).toMatch(/Settings \(Hotels, .*Permissions and limits\)/)
  })

  it('lists only the areas a front desk role opens', () => {
    const lines = ventoLines(desk)
    expect(lines).toMatch(/can open: Reservations, Tape chart, Front desk, Cash/)
    for (const area of ['Employees', 'Finance', 'Analytics', 'Stores']) {
      expect(lines).not.toMatch(new RegExp(`can open: .*\\b${area}\\b`))
    }
    expect(lines).not.toContain('Settings (')
  })

  it('puts the lines in the per-question context and says nothing of any other group', () => {
    const context = contextOf([HOTEL], HOTEL, '2026-12-10', owner)
    expect(context).toContain('Hotel in view: Kora Victoria Island.')
    expect(context).toContain('Switched on for this group:')
    expect(context).not.toMatch(/organization|other group/i)
  })
})

describe('help articles', () => {
  it('places every article in the help centre, and nothing that isn’t one', async () => {
    const files = (await readdir(HELP_DIR, { recursive: true }))
      .filter((f) => f.endsWith('.md') && !f.endsWith('README.md'))
      .map((f) => f.replace(/\.md$/, ''))
      .sort()
    expect(Object.keys(HELP_CATALOG).sort()).toEqual(files)
    expect((await helpArticles()).length).toBe(files.length)
    for (const area of Object.values(AREAS)) {
      if (area.page) expect(ASK_VENTO_PAGES as readonly string[]).toContain(area.page)
    }
  })

  it('reads an article as plain words, without its Related links', () => {
    const article = parseArticle(
      'front-desk/x',
      '# Do a thing\n\nOpen **Front desk**.\n\n## Step\n1. Press [Go](a.md).\n\n## Related\n- [Other](b.md)\n',
    )
    expect(article).toMatchObject({
      folder: 'Front desk',
      title: 'Do a thing',
      intro: 'Open Front desk.',
      sections: [{ heading: 'Step', text: '1. Press Go.' }],
    })
  })

  it('finds the best articles for a how-to question by keywords', async () => {
    const index = indexArticles(await helpArticles())
    const paths = (q: string) => searchHelp(index, q).map((m) => m.article.path)
    expect(paths('move a guest to another room')[0]).toBe('reservations/use-the-tape-chart')
    expect(paths('run night audit')[0]).toBe('front-desk/run-the-night-audit')
    expect(paths('add a staff member')[0]).toBe('hr-and-payroll/employees')
    expect(paths('invite someone to Vento')[0]).toBe('getting-started/invite-your-team')
    // Common words alone ("guest") don't make an article about the question.
    expect(paths('guest app')).toEqual([])
    expect(paths('check in a guest')[0]).toBe('reservations/check-in-a-guest')
    expect(paths('take a room service order')[0]).toBe(
      'restaurant-and-bar/take-a-room-service-order',
    )
    expect(paths('bake a cake')).toEqual([])
    expect(searchHelp(index, 'payroll').length).toBeLessThanOrEqual(3)
  })

  it('trims an article to its opening and the sections that match', async () => {
    const index = indexArticles(await helpArticles())
    const [match] = searchHelp(index, 'move a guest who is in house to another room')
    if (!match) throw new Error('no match')
    const steps = stepsOf(match)
    expect(steps).toContain('Move a guest who is in house:')
    expect(steps.length).toBeLessThanOrEqual(1602)
    expect(steps).not.toMatch(/\]\(|\*\*|Related/)
  })
})

describe('the help tool', () => {
  it('gives the owner payroll’s steps and links its page', async () => {
    const { output, links } = await help(owner, 'run payroll')
    expect(output.articles[0]).toMatchObject({
      title: 'Run payroll and send payslips',
      helpSection: 'HR and payroll',
      page: 'Employees › Payroll',
    })
    expect(links[0]).toEqual({
      label: 'Employees › Payroll',
      to: '/employees/payroll',
      search: {},
      propertyId: HOTEL.id,
    })
  })

  it('never gives the front desk payroll’s steps, and says why', async () => {
    const { output, links } = await help(desk, 'run payroll')
    expect(output.articles.map((a) => a.helpSection)).not.toContain('HR and payroll')
    expect(JSON.stringify(output.articles)).not.toMatch(/payroll/i)
    expect(output.notForThisPerson?.[0]).toEqual({
      title: 'Run payroll and send payslips',
      why: "this person's role doesn't open it",
    })
    expect(links.map((l) => l.to)).not.toContain('/employees/payroll')
  })

  it('gives no steps for a module the group hasn’t switched on', async () => {
    const off = accessOf('owner', ['front_desk', 'hr_payroll', 'analytics', 'ask_vento'])
    const { output } = await help(off, 'plan a roster')
    expect(output.articles.map((a) => a.title)).not.toContain('Plan rosters and check attendance')
    expect(output.notForThisPerson?.[0]).toEqual({
      title: 'Plan rosters and check attendance',
      why: 'not switched on for this group',
    })
    const on = await help(accessOf('owner'), 'plan a roster')
    expect(on.output.articles[0]?.title).toBe('Plan rosters and check attendance')
  })

  it('says when no article matches', async () => {
    const { output, links, empty } = await help(owner, 'bake a cake')
    expect(output.articles).toEqual([])
    expect(output.note).toMatch(/do not guess/)
    expect(links).toEqual([])
    expect(empty).toBe(true)
  })

  it('stays within the strict-tool limit, with help as a tool of its own', () => {
    expect(ASK_VENTO_TOOLS.length).toBeLessThanOrEqual(MAX_STRICT_TOOLS)
    const names = ASK_VENTO_TOOLS.map((t) => t.name)
    expect(names).toContain('vento_help')
    expect(names).not.toContain('revenue_breakdown')
  })
})

describe('the scripted model', () => {
  const ask = async (access: Access, question: string) => {
    const state: ToolState = { used: [], links: [] }
    const model = new MockAskVentoModel()
    const request = {
      instructions: '',
      context: contextOf([HOTEL], HOTEL, '2026-12-10', access),
      history: [],
      question,
      tools: ASK_VENTO_TOOLS,
    }
    const reply = await model.answer(request, toolHandler(ctxOf(access), state), {
      signal: new AbortController().signal,
      maxRounds: 6,
    })
    return { text: reply.kind === 'text' ? reply.text : reply.kind, ...state }
  }

  it('answers "Do we have payroll?" from the context alone', async () => {
    const on = await ask(accessOf('owner', ['front_desk', 'hr_payroll']), 'Do we have payroll?')
    expect(on.text).toBe('Yes, HR & payroll is switched on for your group.')
    // Help is called only for the page's link.
    expect(on.used).toEqual(['vento_help'])
    const off = await ask(accessOf('owner', ['front_desk']), 'Do we have payroll?')
    expect(off.text).toBe(
      "No, HR & payroll isn't switched on for your group. The Vento team can switch it on.",
    )
    expect(off.used).toEqual([])
  })

  it('says room rosters are off without suggesting them', async () => {
    const reply = await ask(
      accessOf('owner', ['front_desk', 'hr_payroll']),
      'Can I use room rosters?',
    )
    expect(reply.text).toBe(
      "No, Rosters & attendance isn't switched on for your group. The Vento team can switch it on.",
    )
    expect(reply.links).toEqual([])
  })

  it('answers a how-to from the article, with its page', async () => {
    const reply = await ask(owner, 'How do I run night audit?')
    expect(reply.text).toMatch(/^Run the night audit\./)
    expect(reply.links.map((l) => l.to)).toContain('/night-audit')
  })

  it('gives the front desk no payroll steps', async () => {
    const reply = await ask(desk, 'How do I run payroll?')
    expect(reply.text).toBe("Run payroll and send payslips: this person's role doesn't open it.")
    expect(reply.links).toEqual([])
  })

  it('says there is no article rather than guessing', async () => {
    expect((await ask(owner, 'How do I bake a cake?')).text).toBe(ASK_VENTO_NO_HELP)
  })
})

describe('who sees which article', () => {
  const titles = (output: HelpOutput) => output.articles.map((a) => a.title)

  it('gives no import steps when neither front desk nor HR & payroll is on', async () => {
    const neither = await help(accessOf('owner', ['analytics', 'ask_vento']), 'import my data')
    expect(titles(neither.output)).not.toContain('Import your data from your old system')
    expect(neither.output.notForThisPerson?.[0]).toEqual({
      title: 'Import your data from your old system',
      why: 'not switched on for this group',
    })
    expect(neither.output.note).toBeUndefined()
    const hrOnly = await help(accessOf('owner', ['hr_payroll']), 'import my data')
    expect(titles(hrOnly.output)[0]).toBe('Import your data from your old system')
  })

  it('keeps a page shut to a role that opens its module', async () => {
    // The front desk opens Cash but not closing someone else's shift.
    const { output } = await help(desk, 'close a shift for someone else')
    expect(titles(output)).not.toContain('Close a shift for someone else')
    expect(output.notForThisPerson).toContainEqual({
      title: 'Close a shift for someone else',
      why: "this person's role doesn't open it",
    })
    const gm = await help(accessOf('general_manager'), 'close a shift for someone else')
    expect(gm.links[0]?.to).toBe('/cash/close-other')
  })

  it('gives an article for everyone even when a module it mentions is off', async () => {
    const { output } = await help(accessOf('owner', ['analytics']), 'internet drops')
    expect(titles(output)[0]).toBe('When the internet or power drops')
  })

  it('links a group page without moving the hotel switch', async () => {
    const { links } = await help(owner, 'invite your team')
    expect(links[0]).toEqual({
      label: 'Settings › Members and roles',
      to: '/settings/members',
      search: {},
    })
  })

  it('reads the help centre from docs/help', () => {
    expect(HELP_DIR.endsWith('docs/help/')).toBe(true)
  })
})
