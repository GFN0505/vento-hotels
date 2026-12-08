// Checks the built web app against bundle-budget.json and fails when a budget is exceeded.
// Run after `vite build`: `pnpm --filter @vento/web size`.

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const dist = new URL('../dist/', import.meta.url)
const budget = JSON.parse(readFileSync(new URL('../bundle-budget.json', import.meta.url), 'utf8'))
const kb = (path) => gzipSync(readFileSync(new URL(path, dist)), { level: 9 }).length / 1024

// What a page loads first: scripts, preloads and stylesheets referenced by its HTML file.
function firstLoad(page) {
  const html = readFileSync(new URL(page, dist), 'utf8')
  const files = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1])
  return {
    js: files.filter((p) => p.endsWith('.js')).reduce((sum, p) => sum + kb(p), 0),
    css: files.filter((p) => p.endsWith('.css')).reduce((sum, p) => sum + kb(p), 0),
  }
}
const { js: initialJs, css: initialCss } = firstLoad('index.html')
// The menu on guests' phones (brick 2b), its own page for a guest's phone on a weak connection.
const guestMenu = firstLoad('menu.html')
// The booking site (Stage 4 brick 1), the same kind of page.
const bookingSite = firstLoad('book.html')
const chunks = readdirSync(new URL('assets/', dist))
  .filter((f) => f.endsWith('.js'))
  .map((f) => ({ file: f, size: kb(`assets/${f}`) }))
  .sort((a, b) => b.size - a.size)
const largest = chunks[0] ?? { file: '(none)', size: 0 }

const checks = [
  ['First page JavaScript', initialJs, budget.initialJsKb],
  [`Largest JavaScript file (${largest.file})`, largest.size, budget.largestChunkKb],
  ['First page CSS', initialCss, budget.initialCssKb],
  ['Guest menu JavaScript', guestMenu.js, budget.guestMenuJsKb],
  ['Guest menu CSS', guestMenu.css, budget.guestMenuCssKb],
  ['Booking site JavaScript', bookingSite.js, budget.bookingSiteJsKb],
  ['Booking site CSS', bookingSite.css, budget.bookingSiteCssKb],
]

let failed = false

// The guest pages' Content-Security-Policy in deploy/Caddyfile allows menu.html's and book.html's
// one inline script by its hash; a changed script must change the hash too, or guests' phones would
// refuse it.
const caddyfile = readFileSync(new URL('../../../deploy/Caddyfile', import.meta.url), 'utf8')
for (const [page, label] of [
  ['menu.html', 'Guest menu'],
  ['book.html', 'Booking site'],
]) {
  const html = readFileSync(new URL(page, dist), 'utf8')
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    const hash = `sha256-${createHash('sha256').update(script).digest('base64')}`
    if (!caddyfile.includes(`'${hash}'`)) {
      failed = true
      console.log(
        `✗ ${label} inline script: put '${hash}' in deploy/Caddyfile's Content-Security-Policy`,
      )
    }
  }
}
for (const [label, size, limit] of checks) {
  const ok = size <= limit
  failed ||= !ok
  console.log(`${ok ? '✓' : '✗'} ${label}: ${size.toFixed(1)} KB of ${limit} KB (gzip)`)
}
if (failed) {
  console.error(
    '\nOver budget. Make the code smaller (split a route, drop or lazy-load a dependency), or raise the budget in apps/web/bundle-budget.json with a reason in the pull request.',
  )
  process.exitCode = 1
}
