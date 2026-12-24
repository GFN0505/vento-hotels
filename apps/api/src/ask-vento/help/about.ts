// About Vento itself (brick 1g, vento_help's topics whats_new and support). What's new: the latest
// entries of CHANGELOG.md, read from disk once like the help articles (the image copies it beside
// the source, deploy/api.Dockerfile), each as its bold title and first sentence. Support: the Vento
// team's email and WhatsApp from the server's settings (VENTO_SUPPORT_EMAIL, VENTO_SUPPORT_WHATSAPP),
// or "contact the Vento team" when neither is set. Plan, price and invoice questions go to support:
// Vento has no billing of its own yet. Nothing about any hotel or guest.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { logger } from '../../observability/log.ts'
import type { ToolOutput } from '../tool-context.ts'
import { plainWords } from './articles.ts'

export const CHANGELOG_FILE = fileURLToPath(new URL('../../../../../CHANGELOG.md', import.meta.url))

export const WHATS_NEW_CAP = 8

export type ChangelogEntry = { kind: string; title: string; summary: string }
export type Changelog = { release: string; entries: ChangelogEntry[] }

const firstSentence = (text: string) => {
  const match = /^(.+?[.!?])(\s|$)/.exec(text)
  return (match?.[1] ?? text).slice(0, 240)
}

// The newest release section (the first "## "), its entries in the file's order (newest first).
export function parseChangelog(markdown: string): Changelog {
  let release = ''
  let kind = ''
  const entries: ChangelogEntry[] = []
  for (const line of markdown.split('\n')) {
    if (line.startsWith('## ')) {
      if (release) break
      release = plainWords(line.slice(3)).replace(/^\[(.+)\]$/, '$1')
    } else if (release && line.startsWith('### ')) {
      kind = line.slice(4).trim()
    } else if (release && line.startsWith('- ')) {
      const bold = /^- \*\*(.+?)\*\*\s*(.*)$/.exec(line)
      const title = plainWords(bold?.[1] ?? line.slice(2)).replace(/[.:]$/, '')
      const summary = bold?.[2] ? firstSentence(plainWords(bold[2])) : ''
      entries.push({ kind, title, summary })
    }
  }
  return { release, entries }
}

let loaded: Promise<Changelog> | null = null

export function changelog(file = CHANGELOG_FILE): Promise<Changelog> {
  loaded ??= readFile(file, 'utf8')
    .then(parseChangelog)
    .catch((error: unknown) => {
      logger.warn({ err: error }, 'CHANGELOG.md not found: Ask Vento has no "what\'s new"')
      return { release: '', entries: [] }
    })
  return loaded
}

export async function whatsNew(): Promise<ToolOutput> {
  const { release, entries } = await changelog()
  const shown = entries.slice(0, WHATS_NEW_CAP)
  return {
    output:
      shown.length === 0
        ? { note: "Vento's list of changes isn't available on this server." }
        : {
            release: release === 'Unreleased' ? 'the latest changes, not yet numbered' : release,
            entries: shown,
            more: entries.length - shown.length,
          },
    links: [],
    empty: true,
  }
}

export type SupportContact = { email: string | null; whatsapp: string | null }

export const NO_BILLING =
  "Vento doesn't show the group's plan, price or invoices yet: those questions go to Vento support."

export function supportContact(support: SupportContact | undefined): ToolOutput {
  const email = support?.email ?? null
  const whatsapp = support?.whatsapp ?? null
  return {
    output: {
      ...(email ? { email } : {}),
      ...(whatsapp ? { whatsapp } : {}),
      ...(email || whatsapp ? {} : { contact: 'Contact the Vento team who set up your group.' }),
      subscription: NO_BILLING,
    },
    links: [],
    empty: true,
  }
}
