// Hotel staff never load the Vento admin's code (decision 0050): the hotel app imports nothing from
// the admin contract or the admin app.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const SRC = fileURLToPath(new URL('.', import.meta.url))

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [path] : []
  })
}

test('the hotel app imports nothing from the Vento admin', () => {
  const offenders = sourceFiles(SRC).filter((file) =>
    /from ['"](@vento\/shared\/admin|@admin\/|[./]*admin\/src)/.test(readFileSync(file, 'utf8')),
  )
  expect(offenders).toEqual([])
})

test("the shared package's root never re-exports the admin contract", () => {
  const root = readFileSync(join(SRC, '../../../packages/shared/src/index.ts'), 'utf8')
  expect(root).not.toMatch(/admin/)
})
