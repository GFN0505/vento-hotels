// Outlets, tables and menus (Stage 3 brick 1, spec: docs/specs/stage-3-outlets-and-menus.md):
// Restaurant & bar › Menu and Outlets and tables. Reading the setup needs pos.setup; the device menu
// is also read by anyone who works the POS (cached for offline selling). Changes need pos.setup, a
// personal sign-in and a connection, except Available, which the F&B manager may flip on the
// restaurant tablet. Behind the restaurant_pos switch. Brick 2 adds the device's outlet, the table
// map and the check commands.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { newGuestMenuLinkInputSchema, setGuestMenuInputSchema } from '../guest-menu.ts'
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
  removeItemPhotoInputSchema,
  saveCategoryInputSchema,
  saveItemInputSchema,
  saveOutletInputSchema,
  saveStationInputSchema,
  saveTableInputSchema,
  setAvailableInputSchema,
  setItemPhotoInputSchema,
  stationSchema,
  tableSchema,
  tablesInputSchema,
  tablesSchema,
} from '../pos.ts'
import {
  billInputSchema,
  mergeInputSchema,
  payInputSchema,
  posChecksSchema,
  posInHouseSchema,
  postToRoomInputSchema,
  splitInputSchema,
} from '../pos-bills.ts'
import {
  addLinesInputSchema,
  compInputSchema,
  openCheckInputSchema,
  posApproversSchema,
  posCheckInputSchema,
  posCheckSchema,
  posFloorInputSchema,
  posFloorSchema,
  sendInputSchema,
  setCoversInputSchema,
  setHomeOutletInputSchema,
  thisPosDeviceSchema,
  voidSentInputSchema,
  voidUnsentInputSchema,
} from '../pos-orders.ts'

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
    // An item's photo for the guests' menu (brick 2c, spec: docs/specs/stage-3-menu-photos.md):
    // pos.setup, a personal sign-in and a connection.
    setItemPhoto: oc.input(setItemPhotoInputSchema).output(menuItemSchema),
    removeItemPhoto: oc.input(removeItemPhotoInputSchema).output(menuItemSchema),
    // Menu on guests' phones (brick 2b, spec: docs/specs/stage-3-qr-menu.md): pos.setup, a personal
    // sign-in and a connection. The guest's page itself reads GET /api/guest-menu/:slug (no session).
    setGuestMenu: oc.input(setGuestMenuInputSchema).output(outletSchema),
    newGuestMenuLink: oc.input(newGuestMenuLinkInputSchema).output(outletSchema),
    // Take orders and send (brick 2, spec: docs/specs/stage-3-take-orders.md): pos.order, PIN
    // session OK; every check command is on the offline allow-list and goes through the outbox.
    // The browser's device and its home outlet; choosing it needs pos.setup, a personal sign-in
    // and a connection.
    thisDevice: oc.output(thisPosDeviceSchema),
    setHomeOutlet: oc.input(setHomeOutletInputSchema).output(thisPosDeviceSchema),
    // An outlet's tables with their open checks (the table map; the order screen reads it too).
    floor: oc.input(posFloorInputSchema).output(posFloorSchema),
    check: {
      get: oc.input(posCheckInputSchema).output(posCheckSchema),
      open: oc.input(openCheckInputSchema).output(posCheckSchema),
      addLines: oc.input(addLinesInputSchema).output(posCheckSchema),
      setCovers: oc.input(setCoversInputSchema).output(posCheckSchema),
      send: oc.input(sendInputSchema).output(posCheckSchema),
      voidUnsent: oc.input(voidUnsentInputSchema).output(posCheckSchema),
      // Brick 4 (spec: docs/specs/stage-3-voids-and-comps.md): pos.void_after_send, or a manager's
      // approval; on the offline allow-list.
      voidSent: oc.input(voidSentInputSchema).output(posCheckSchema),
      comp: oc.input(compInputSchema).output(posCheckSchema),
      // Brick 5 (spec: docs/specs/stage-3-bills-and-payments.md): bill (and reprint), split and merge
      // need pos.order; pay needs payment.take and the taker's open shift. All on the offline allow-list.
      bill: oc.input(billInputSchema).output(posCheckSchema),
      split: oc.input(splitInputSchema).output(posChecksSchema),
      merge: oc.input(mergeInputSchema).output(posChecksSchema),
      pay: oc.input(payInputSchema).output(posCheckSchema),
      postToRoom: oc.input(postToRoomInputSchema).output(posCheckSchema),
    },
    // Who may approve on this tablet, with PIN verifiers for offline (a registered POS tablet).
    approvers: oc.input(z.object({ propertyId: idSchema })).output(posApproversSchema),
    // Rooms with a guest in house, for post to room (cached on the tablet for offline).
    inHouse: oc.input(z.object({ propertyId: idSchema })).output(posInHouseSchema),
  },
}
