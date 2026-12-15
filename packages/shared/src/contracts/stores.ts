// Stores, items and stock counts (spec: docs/specs/stage-5-stores.md). Behind the inventory switch
// and online only. Stores, stock and counts belong to a hotel and need access to it; items are
// group-wide. Reading needs stock.setup, stock.count, stock.approve_count or ledger.view; quantities
// are hidden from someone who only counts. No input carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from '../ids.ts'
import { pageSchema } from '../pagination.ts'
import {
  addToStoreSchema,
  archiveStockItemSchema,
  archiveStoreSchema,
  cancelCountSchema,
  countSheetSchema,
  countViewSchema,
  createStockItemSchema,
  createStoreSchema,
  listStockItemsSchema,
  setCountLimitSchema,
  setLevelsSchema,
  setOpeningStockSchema,
  stockItemSchema,
  storeDetailSchema,
  storesViewSchema,
  submitStockCountSchema,
  updateStockItemSchema,
  updateStoreSchema,
} from '../stores.ts'

// `data.code` on errors from these procedures.
export const STORES_ERROR_CODES = [
  'FEATURE_OFF',
  'STORE_NOT_FOUND',
  'STORE_NAME_TAKEN',
  'STORE_ARCHIVED',
  'STORE_CHANGED',
  'STOCK_ITEM_NOT_FOUND',
  'STOCK_ITEM_NAME_TAKEN',
  'STOCK_ITEM_ARCHIVED',
  'STOCK_ITEM_CHANGED',
  'ALREADY_IN_STORE',
  'OPENING_SET',
  'OPENING_OVER_LEDGER',
  'COUNT_NOT_FOUND',
  'COUNT_EMPTY',
  'COUNT_WAITING',
  'COUNT_NOT_WAITING',
  'COUNT_STOCK_MOVED',
  'NO_COUNT_APPROVER',
  'WRONG_PIN',
  'PIN_LOCKED',
  'PIN_NEEDS_RESET',
  'NEEDS_PIN',
  'MONTH_LOCKED',
  'IDEMPOTENCY_CONFLICT',
] as const
export type StoresErrorCode = (typeof STORES_ERROR_CODES)[number]

export const storesContract = {
  stores: {
    overview: oc.input(z.object({ propertyId: idSchema })).output(storesViewSchema),
    get: oc.input(z.object({ storeId: idSchema })).output(storeDetailSchema),
    create: oc.input(createStoreSchema).output(storeDetailSchema),
    update: oc.input(updateStoreSchema).output(storeDetailSchema),
    archive: oc.input(archiveStoreSchema).output(storeDetailSchema),
    items: oc.input(listStockItemsSchema).output(pageSchema(stockItemSchema)),
    createItem: oc.input(createStockItemSchema).output(stockItemSchema),
    updateItem: oc.input(updateStockItemSchema).output(stockItemSchema),
    archiveItem: oc.input(archiveStockItemSchema).output(stockItemSchema),
    addItem: oc.input(addToStoreSchema).output(storeDetailSchema),
    setLevels: oc.input(setLevelsSchema).output(storeDetailSchema),
    setOpening: oc.input(setOpeningStockSchema).output(storeDetailSchema),
    // The blind count: names and units only.
    countSheet: oc.input(z.object({ storeId: idSchema })).output(countSheetSchema),
    submitCount: oc.input(submitStockCountSchema).output(countViewSchema),
    count: oc.input(z.object({ countId: idSchema })).output(countViewSchema),
    cancelCount: oc.input(cancelCountSchema).output(countViewSchema),
    setCountLimit: oc.input(setCountLimitSchema).output(z.object({ limit: z.string() })),
  },
}
