// Ask Vento's help tool (vento_help): the two or three help articles that best match a "How do
// I…?" question, among those this person may use: the article's module is switched on for the
// group and their role opens its page. Articles they can't use come back as titles with why, never
// with steps, so a front desk clerk never reads how payroll is run. No figures, no guest data.
import type { AskVentoLink } from '@vento/shared'
import { z } from 'zod'
import { AREAS, type Area, opens } from '../areas.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { supportContact, whatsNew } from './about.ts'
import { type HelpArticle, helpArticles } from './articles.ts'
import { HELP_CATALOG } from './catalog.ts'
import { type HelpIndex, indexArticles, searchHelp, stepsOf } from './search.ts'

// Brick 1g: what's new in Vento and how to reach its support team sit beside the how-tos, so the
// tools stay at 16. Older callers send no topic: a how-to.
export const HELP_TOPICS = ['how_to', 'whats_new', 'support'] as const
export const helpInput = z.object({
  query: z.string().trim().max(200),
  topic: z.enum(HELP_TOPICS).default('how_to'),
})

export const NO_ARTICLE =
  'No help article matches. Say Vento has no help article on that yet; do not guess the steps.'

const areaOf = (article: HelpArticle): Area | undefined => {
  const key = HELP_CATALOG[article.path]
  return key ? AREAS[key] : undefined
}

function whyNot(ctx: ToolContext, area: Area): string {
  return area.features.length > 0 && !area.features.some((f) => ctx.access.features.includes(f))
    ? 'not switched on for this group'
    : "this person's role doesn't open it"
}

export function linkOf(ctx: ToolContext, area: Area): AskVentoLink | null {
  if (!area.page) return null
  // A group page leaves the hotel switch as it is; a hotel's page opens on the hotel in view.
  if (area.group) return { label: area.label, to: area.page, search: {} }
  return { label: area.label, to: area.page, search: {}, propertyId: ctx.inView?.id ?? null }
}

let indexed: Promise<HelpIndex> | null = null
// An article not yet placed in the catalog is shown to nobody.
const helpIndex = () => {
  indexed ??= helpArticles().then((all) => indexArticles(all.filter((a) => areaOf(a))))
  return indexed
}

export async function ventoHelp(ctx: ToolContext, raw: unknown): Promise<ToolOutput> {
  const { query, topic } = helpInput.parse(raw)
  if (topic === 'whats_new') return whatsNew()
  if (topic === 'support') return supportContact(ctx.support)
  const index = await helpIndex()
  const usable = (a: HelpArticle) => {
    const area = areaOf(a)
    return area ? opens(ctx.access, area) : false
  }
  // Ranked across the whole help centre, so a weak match this person may use doesn't stand in
  // for the article the question is about when that one is closed to them.
  const ranked = searchHelp(index, query)
  const matches = ranked.filter((m) => usable(m.article))
  const elsewhere = ranked
    .filter((m) => !usable(m.article) && m.score > (matches[0]?.score ?? 0))
    .slice(0, 2)
  const links = matches
    .map((m) => {
      const area = areaOf(m.article)
      return area ? linkOf(ctx, area) : null
    })
    .filter((l): l is AskVentoLink => l !== null)
  return {
    output: {
      articles: matches.map((m) => ({
        title: m.article.title,
        helpSection: m.article.folder,
        page: areaOf(m.article)?.page ? areaOf(m.article)?.label : null,
        steps: stepsOf(m),
      })),
      ...(matches.length === 0 && elsewhere.length === 0 ? { note: NO_ARTICLE } : {}),
      // Better matches this person can't use: titles only.
      ...(elsewhere.length > 0
        ? {
            notForThisPerson: elsewhere.map((m) => {
              const area = areaOf(m.article)
              return { title: m.article.title, why: area ? whyNot(ctx, area) : '' }
            }),
          }
        : {}),
    },
    links,
    empty: matches.length === 0,
  }
}
