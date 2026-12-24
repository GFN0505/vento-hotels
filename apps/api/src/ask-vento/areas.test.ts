// Ask Vento's areas against the web app's own lists, read as text (the API can't import the web):
// each menu area has its menu entry's feature and `needs`, and each Settings area its section's
// feature(s) and `needs`, so what Ask Vento says a person opens can't drift from what they see.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AREAS, type Area } from './areas.ts'

const web = (path: string) =>
  readFile(fileURLToPath(new URL(`../../../web/src/${path}`, import.meta.url)), 'utf8')

type Declared = { features: string[]; needs: string[] }

const quoted = (text: string | undefined) =>
  [...(text ?? '').matchAll(/'([a-z_.]+)'/g)].map((m) => m[1] ?? '').sort()

// Each `{ to: '…', … }` entry in a list, by its path (a `landing: { to: … }` inside an entry is
// skipped: it is written on one line or starts with `landing:`).
function entriesOf(source: string, starts: RegExp): Map<string, Declared> {
  const out = new Map<string, Declared>()
  for (const chunk of source.split(starts).slice(1)) {
    const to = /^\s*to: '([^']+)'/.exec(chunk)?.[1] ?? /to: '([^']+)'/.exec(chunk)?.[1]
    if (!to || out.has(to)) continue
    const feature = /\bfeature: '([a-z_]+)'/.exec(chunk)?.[1]
    const features = /\bfeatures: \[([^\]]*)\]/.exec(chunk)?.[1]
    out.set(to, {
      features: features ? quoted(features) : feature ? [feature] : [],
      needs: quoted(/\bneeds: \[([^\]]*)\]/.exec(chunk)?.[1]),
    })
  }
  return out
}

const declaredOf = (area: Area): Declared => ({
  features: [...area.features].sort(),
  needs: [...new Set(area.needs)].sort(),
})

describe('Ask Vento areas', () => {
  it('match the web menu, entry by entry', async () => {
    const source = await web('lib/navigation.ts')
    const menu = entriesOf(source, /\n {6}\{\n(?= {8}to: )/)
    const areas = Object.values(AREAS as Record<string, Area>).filter(
      (a) => a.menu && a.page !== '/ask',
    )
    expect(areas.length).toBe(menu.size)
    for (const area of areas) {
      expect(declaredOf(area), area.label).toEqual(menu.get(area.page ?? ''))
    }
  })

  it('match the Settings sections', async () => {
    const source = await web('routes/_app/settings.tsx')
    const list = source.slice(source.indexOf('const SECTIONS = ['), source.indexOf('] as const'))
    const sections = entriesOf(list, /\{\s*(?=to: ')/)
    const areas = Object.values(AREAS as Record<string, Area>).filter((a) =>
      a.label.startsWith('Settings › '),
    )
    // Ask Vento needs only the sections help articles live in; each of those must be there.
    expect(areas.length).toBeGreaterThan(0)
    for (const area of areas) {
      expect(declaredOf(area), area.label).toEqual(sections.get(area.page ?? ''))
    }
  })
})
