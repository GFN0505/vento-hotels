// The help centre's articles (docs/help/**/*.md) as Ask Vento reads them: title, help centre
// section, the words before the first heading and each section. Read from disk once, on first use
// or at start (the API runs its source directly, so there's no build step to bundle them into; the
// image copies docs/help beside the source, deploy/api.Dockerfile). Markdown is flattened to plain
// words: no links, images or bold, as the answer is plain text and Vento adds the page buttons.
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { logger } from '../../observability/log.ts'
import { HELP_FOLDERS } from './catalog.ts'

export type HelpSection = { heading: string; text: string }
export type HelpArticle = {
  // "front-desk/run-the-night-audit"
  path: string
  folder: string
  title: string
  intro: string
  sections: HelpSection[]
}

export const HELP_DIR = fileURLToPath(new URL('../../../../../docs/help/', import.meta.url))

// Ends of a section that only point elsewhere.
const SKIPPED = new Set(['related'])

export function plainWords(markdown: string): string {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|\W)_([^_]+)_(?=\W|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function parseArticle(path: string, markdown: string): HelpArticle {
  const folder = path.split('/')[0] ?? ''
  let title = path
  const intro: string[] = []
  const sections: { heading: string; lines: string[] }[] = []
  for (const line of markdown.split('\n')) {
    if (line.startsWith('# ')) title = plainWords(line.slice(2))
    else if (line.startsWith('## '))
      sections.push({ heading: plainWords(line.slice(3)), lines: [] })
    else (sections.at(-1)?.lines ?? intro).push(line)
  }
  return {
    path,
    folder: HELP_FOLDERS[folder] ?? folder,
    title,
    intro: plainWords(intro.join('\n')),
    sections: sections
      .filter((s) => !SKIPPED.has(s.heading.toLowerCase()))
      .map((s) => ({ heading: s.heading, text: plainWords(s.lines.join('\n')) })),
  }
}

// One article, or null for a file that can't be read or has no title: skipped, never a failure
// of the whole help centre.
async function readOne(dir: string, file: string): Promise<HelpArticle | null> {
  const path = relative(dir, file).split(sep).join('/').replace(/\.md$/, '')
  try {
    const markdown = await readFile(file, 'utf8')
    if (!/^# /m.test(markdown)) throw new Error('no title')
    return parseArticle(path, markdown)
  } catch (error) {
    logger.warn({ article: path, err: error }, 'Help article skipped')
    return null
  }
}

async function readAll(dir: string): Promise<HelpArticle[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])
  const files = entries
    .filter((e) => e.isFile() && e.name.endsWith('.md') && e.name !== 'README.md')
    .map((e) => join(e.parentPath, e.name))
    .sort()
  const read = await Promise.all(files.map((file) => readOne(dir, file)))
  return read.filter((a): a is HelpArticle => a !== null)
}

let loaded: Promise<HelpArticle[]> | null = null

// Every article, read once. None (a missing folder) means Ask Vento finds no help: the server
// warns at start.
export function helpArticles(): Promise<HelpArticle[]> {
  loaded ??= readAll(HELP_DIR)
  return loaded
}
