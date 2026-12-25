// An email's look and logo stay in their group (decision 0049): a hotel's brand and logo are read
// only with its own group's id, and only a confirmed logo upload is ever attached. Against the real
// test database; nothing is sent.
import { newId } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileUploads, properties } from '../db/schema/tenancy.ts'
import { QueuedEmailProvider } from '../jobs/queue.ts'
import { MemoryStorageProvider } from '../providers/storage.ts'
import { koraLogo } from '../seed/logo.ts'
import { type Kora, koraGroup } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { hotelBrand } from './brand.ts'
import { logoImage } from './inline-logo.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('brand and logo isolation', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  const storage = new MemoryStorageProvider()
  let mine: Kora
  let theirs: Kora
  const upload = async (
    k: Kora,
    extra: { status?: 'pending' | 'confirmed'; purpose?: string } = {},
  ) => {
    const id = newId()
    const storageKey = `logos/${k.orgId}/${k.vi.id}/${id}.png`
    await storage.put(storageKey, koraLogo(), 'image/png')
    await t.db.insert(fileUploads).values({
      id,
      organizationId: k.orgId,
      propertyId: k.vi.id,
      purpose: extra.purpose ?? 'property_logo',
      storageKey,
      contentType: 'image/png',
      byteSize: koraLogo().byteLength,
      status: extra.status ?? 'confirmed',
    })
    return id
  }
  let logoId: string

  beforeAll(async () => {
    mine = await koraGroup(t)
    theirs = await koraGroup(t)
    logoId = await upload(mine)
    await t.db.update(properties).set({ logoUploadId: logoId }).where(eq(properties.id, mine.vi.id))
  })

  it('reads a hotel’s look only with its own group', async () => {
    const brand = await hotelBrand(t.db, mine.orgId, mine.vi.id)
    expect(brand?.name).toBe('Kora Victoria Island')
    expect(brand?.logo).toEqual({ organizationId: mine.orgId, uploadId: logoId })
    expect(await hotelBrand(t.db, theirs.orgId, mine.vi.id)).toBeNull()
  })

  it('attaches only this group’s confirmed logo', async () => {
    const deps = { db: t.db, storage }
    const ref = (organizationId: string, uploadId: string) =>
      ({ kind: 'upload', organizationId, uploadId }) as const
    expect((await logoImage(deps, ref(mine.orgId, logoId)))?.cid).toBe('logo')
    expect(await logoImage(deps, ref(theirs.orgId, logoId))).toBeNull()
    expect(
      await logoImage(deps, ref(mine.orgId, await upload(mine, { status: 'pending' }))),
    ).toBeNull()
    expect(
      await logoImage(deps, ref(mine.orgId, await upload(mine, { purpose: 'guest_id' }))),
    ).toBeNull()
    expect(await logoImage({ db: t.db }, ref(mine.orgId, logoId))).toBeNull()
  })
})

describe('the email queue', () => {
  it('refuses image bytes: the logo travels as an id', async () => {
    const queue = new QueuedEmailProvider({ send: async () => undefined } as never)
    await expect(
      queue.send({
        to: 'a@example.test',
        subject: 's',
        text: 't',
        inlineImages: [{ cid: 'logo', contentType: 'image/png', content: new Uint8Array([1]) }],
      }),
    ).rejects.toThrow('Attachments are not sent through the email queue')
  })
})
