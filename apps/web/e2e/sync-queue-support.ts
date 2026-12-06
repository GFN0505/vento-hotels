// For the sync queue's tests: the device's outbox read and written directly (a refused check-in or another person's change can't be made on demand from the UI).
import { expect, type Page } from '@playwright/test'

type Item = Record<string, unknown>

// The outbox's commands, as kept in IndexedDB (apps/web/src/offline/store.ts).
export function readOutbox(page: Page): Promise<Item[]> {
  return page.evaluate(
    () =>
      new Promise<Item[]>((resolve) => {
        const request = indexedDB.open('vento-outbox')
        request.onsuccess = () => {
          const db = request.result
          if (!db.objectStoreNames.contains('kv')) {
            db.close()
            return resolve([])
          }
          const get = db.transaction('kv').objectStore('kv').get('commands')
          get.onsuccess = () => {
            db.close()
            resolve((get.result as Item[] | undefined) ?? [])
          }
        }
        request.onerror = () => resolve([])
      }),
  )
}

// Adds commands to the device's outbox; the app reads them on its next load.
export function addToOutbox(page: Page, items: Item[]): Promise<void> {
  return page.evaluate(
    (added) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('vento-outbox')
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains('kv')) {
            request.result.createObjectStore('kv')
          }
        }
        request.onsuccess = () => {
          const db = request.result
          const store = db.transaction('kv', 'readwrite').objectStore('kv')
          const get = store.get('commands')
          get.onsuccess = () => {
            const put = store.put([...((get.result as unknown[]) ?? []), ...added], 'commands')
            put.onsuccess = () => {
              db.close()
              resolve()
            }
            put.onerror = () => reject(put.error)
          }
        }
        request.onerror = () => reject(request.error)
      }),
    items,
  )
}

// A check-in Vento refused while the person was offline: its sealed details already deleted.
export const refusedCheckIn = (memberId: string, propertyId: string) => ({
  kind: 'stays.checkIn',
  state: 'attention',
  problem: 'refused',
  message: "Daniel Mensah's check-in to 502 couldn't sync: 502 went out of order at 11:40.",
  memberId,
  label: 'Daniel Mensah checked in to 502',
  guestName: 'Daniel Mensah',
  roomNumber: '502',
  sealed: '',
  input: {
    idempotencyKey: '019a0000-0000-7000-8000-00000000c001',
    occurredAt: new Date().toISOString(),
    propertyId,
    stayId: '019a0000-0000-7000-8000-00000000c002',
    version: 1,
    roomId: '019a0000-0000-7000-8000-00000000c003',
    businessDate: '2026-12-06',
    durationSeconds: 60,
    source: 'offline',
    printCard: false,
  },
})

// Someone else's change on a shared device: counted, never shown or sent.
export const othersChange = (propertyId: string) => ({
  kind: 'rooms.setStatus',
  state: 'waiting',
  memberId: 'someone-else',
  label: '1104 marked dirty',
  input: {
    idempotencyKey: '019a0000-0000-7000-8000-00000000d001',
    occurredAt: new Date().toISOString(),
    propertyId,
    roomId: '019a0000-0000-7000-8000-00000000d002',
    status: 'dirty',
  },
})

// The app is kept on the device and the data last seen is saved (a moment after it loads), so a
// reload offline opens signed in (as offline.spec.ts).
export async function savedForOffline(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready)
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const request = indexedDB.open('vento')
            request.onsuccess = () => {
              const db = request.result
              if (!db.objectStoreNames.contains('kv')) {
                db.close()
                return resolve(false)
              }
              const get = db.transaction('kv').objectStore('kv').get('queries')
              get.onsuccess = () => {
                db.close()
                resolve(Boolean(get.result))
              }
              get.onerror = () => {
                db.close()
                resolve(false)
              }
            }
            request.onerror = () => resolve(false)
          }),
      ),
    )
    .toBe(true)
}
