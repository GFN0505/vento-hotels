// Finding the help articles for a "How do I…?" question by keywords (no embeddings): each word of
// the question counts by how rare it is across the help centre, most in a title, then in a
// section's heading, then in its words. The best two or three articles come back, each with the
// sections that match, trimmed.
import type { HelpArticle, HelpSection } from './articles.ts'

const STOP = new Set(
  `a an and any are as at be by can could do does for from get go how i if in into is it its me my
  of on or our so some that the their them then there this to up us use using want we what when
  where which who why will with would you your another other new one vento please way`.split(/\s+/),
)

// Words staff say for what the articles call something else.
const ALSO: Record<string, string[]> = {
  staff: ['employee', 'team', 'member'],
  employee: ['staff'],
  worker: ['staff', 'employee'],
  user: ['member', 'team', 'invite'],
  salary: ['payroll', 'pay'],
  wage: ['payroll', 'pay'],
  rota: ['roster'],
  price: ['rate'],
  bill: ['folio', 'bill'],
  vat: ['tax'],
  password: ['signin'],
}

// A rough stem, so "moving", "moved" and "move" meet.
export function stem(word: string): string {
  let w = word
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3)
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2)
  else if (w.length > 4 && w.endsWith('es') && !w.endsWith('ses')) w = w.slice(0, -1)
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1)
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1)
  return w
}

// Phrases that mean one thing, so "check in" doesn't find check-out and "room service" doesn't
// find "out of order".
const PHRASES: [RegExp, string][] = [
  [/\bcheck[\s-]?in\b/g, 'checkin'],
  [/\bcheck[\s-]?out\b/g, 'checkout'],
  [/\bwalk[\s-]?in\b/g, 'walkin'],
  [/\bno[\s-]?shows?\b/g, 'noshow'],
  [/\bout[\s-]of[\s-]order\b/g, 'outoforder'],
  [/\broom[\s-]service\b/g, 'roomservice'],
  [/\bnight[\s-]audit\b/g, 'nightaudit'],
  [/\bsign[\s-]?in\b/g, 'signin'],
  [/\blog[\s-]?in\b/g, 'signin'],
]

export function wordsOf(text: string): string[] {
  let lower = text.toLowerCase().replace(/[’']/g, '')
  for (const [phrase, word] of PHRASES) lower = lower.replace(phrase, word)
  return lower
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem)
}

const wordSet = (text: string) => new Set(wordsOf(text))

type Indexed = {
  article: HelpArticle
  title: Set<string>
  intro: Set<string>
  sections: { section: HelpSection; heading: Set<string>; text: Set<string> }[]
  all: Set<string>
}

export type HelpIndex = readonly Indexed[]

export function indexArticles(articles: readonly HelpArticle[]): Indexed[] {
  return articles.map((article) => {
    const sections = article.sections.map((section) => ({
      section,
      heading: wordSet(section.heading),
      text: wordSet(section.text),
    }))
    const title = wordSet(article.title)
    const intro = wordSet(article.intro)
    const all = new Set([...title, ...intro, ...sections.flatMap((s) => [...s.heading, ...s.text])])
    return { article, title, intro, sections, all }
  })
}

// How rare each word is across every article (a word in every article counts for little).
function rarity(index: readonly Indexed[]): (word: string) => number {
  const n = index.length
  const df = new Map<string, number>()
  for (const entry of index) for (const w of entry.all) df.set(w, (df.get(w) ?? 0) + 1)
  return (word) => Math.log(1 + n / (df.get(word) ?? n))
}

function queryWords(query: string): string[] {
  const words = wordsOf(query)
  const extra = words.flatMap((w) => ALSO[w] ?? []).map(stem)
  return [...new Set([...words, ...extra])]
}

export type Match = { article: HelpArticle; score: number; sections: HelpSection[] }

// Below this share of the question's weight found in an article, it isn't about the question.
const MIN_COVER = 0.45
// …and at least this share in its title or headings.
const MIN_NAMED = 0.4
const MAX_ARTICLES = 3
// Articles well behind the best one are about something else.
const RELATIVE = 0.6

// Words weigh by how rare they are across the whole help centre.
export function searchHelp(index: readonly Indexed[], query: string): Match[] {
  const words = queryWords(query)
  if (words.length === 0 || index.length === 0) return []
  const weight = rarity(index)
  // Synonyms help find an article but don't count towards what the question asked.
  const asked = new Set(wordsOf(query))
  const askedWeight = [...asked].reduce((sum, w) => sum + weight(w), 0)
  const scored = index.map((entry) => {
    let score = 0
    let found = 0
    // An article about the question names its main words in its title or a heading.
    let named = 0
    for (const w of words) {
      const value = weight(w)
      const where = entry.title.has(w)
        ? 3
        : entry.sections.some((s) => s.heading.has(w))
          ? 2
          : entry.all.has(w)
            ? 1
            : 0
      score += value * where
      if (where > 0 && asked.has(w)) found += value
      if (where > 1 && asked.has(w)) named += value
    }
    const sectionScore = (s: Indexed['sections'][number]) =>
      words.reduce((sum, w) => sum + weight(w) * (s.heading.has(w) ? 2 : s.text.has(w) ? 1 : 0), 0)
    const ranked = entry.sections
      .map((s) => ({ s, score: sectionScore(s) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
    // The best section counts again, so an article with the task as a heading wins; the title and
    // opening count as a section of their own, for articles that are one task with no headings.
    const opening = words.reduce(
      (sum, w) => sum + weight(w) * (entry.title.has(w) ? 2 : entry.intro.has(w) ? 1 : 0),
      0,
    )
    score += Math.max(ranked[0]?.score ?? 0, opening)
    const best = ranked.slice(0, 2).map((r) => r.s.section)
    // Keep the article's order, so steps read as written.
    const sections = entry.article.sections.filter((s) => best.includes(s))
    const cover = askedWeight && named >= askedWeight * MIN_NAMED ? found / askedWeight : 0
    return { article: entry.article, score, cover, sections }
  })
  const fits = scored.filter((m) => m.cover >= MIN_COVER).sort((a, b) => b.score - a.score)
  const top = fits[0]?.score ?? 0
  return fits
    .filter((m) => m.score >= top * RELATIVE)
    .slice(0, MAX_ARTICLES)
    .map(({ article, score, sections }) => ({ article, score, sections }))
}

const MAX_INTRO = 500
const MAX_STEPS = 1600

function cut(text: string, max: number): string {
  if (text.length <= max) return text
  const end = text.lastIndexOf('\n', max)
  return `${text.slice(0, end > max / 2 ? end : max).trimEnd()} …`
}

// The article's opening and its matching sections (the first section when none matches).
export function stepsOf(match: Match): string {
  const sections = match.sections.length > 0 ? match.sections : match.article.sections.slice(0, 1)
  const parts = [
    cut(match.article.intro, MAX_INTRO),
    ...sections.map((s) => `${s.heading}:\n${s.text}`),
  ].filter(Boolean)
  return cut(parts.join('\n\n'), MAX_STEPS)
}
