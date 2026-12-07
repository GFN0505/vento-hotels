// Outlets, tables and menus (Stage 3 brick 1, spec: docs/specs/stage-3-outlets-and-menus.md):
// Restaurant & bar › Menu and Outlets and tables. Reading the setup needs pos.setup; the device menu
// is also read by anyone who works the POS (cached for offline selling). Changes need pos.setup, a
// personal sign-in and a connection, except Available, which the F&B manager may flip on the
// restaurant tablet. Behind the restaurant_pos switch.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from '../ids.ts'
import {
  archiveInputSchema,
  categorySchema,
  itemsInputSchema,
  itemsPageSchema,
  menuItemSchema,
  moveCategoryInputSchema,
  outletSchema,
  posHotelInputSchema,
  posMenuSchema,
  posSetupSchema,
  saveCategoryInputSchema,
  saveItemInputSchema,
  saveOutletInputSchema,
  saveStationInputSchema,
  saveTableInputSchema,
  setAvailableInputSchema,
  stationSchema,
  tableSchema,
  tablesInputSchema,
  tablesSchema,
} from '../pos.ts'

const archived = z.object({ id: idSchema })

export const posContract = {
  pos: {
    setup: oc.input(posHotelInputSchema).output(posSetupSchema),
    items: oc.input(itemsInputSchema).output(itemsPageSchema),
    tables: oc.input(tablesInputSchema).output(tablesSchema),
    menu: oc.input(posHotelInputSchema).output(posMenuSchema),
    saveOutlet: oc.input(saveOutletInputSchema).output(outletSchema),
    archiveOutlet: oc.input(archiveInputSchema).output(archived),
    saveTable: oc.input(saveTableInputSchema).output(tableSchema),
    archiveTable: oc.input(archiveInputSchema).output(archived),
    saveStation: oc.input(saveStationInputSchema).output(stationSchema),
    archiveStation: oc.input(archiveInputSchema).output(archived),
    saveCategory: oc.input(saveCategoryInputSchema).output(categorySchema),
    moveCategory: oc.input(moveCategoryInputSchema).output(archived),
    archiveCategory: oc.input(archiveInputSchema).output(archived),
    saveItem: oc.input(saveItemInputSchema).output(menuItemSchema),
    setAvailable: oc.input(setAvailableInputSchema).output(menuItemSchema),
    archiveItem: oc.input(archiveInputSchema).output(archived),
    restoreItem: oc.input(archiveInputSchema).output(menuItemSchema),
  },
}
