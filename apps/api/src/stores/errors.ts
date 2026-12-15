// Stores errors in the spec's words ("Empty, error and edge cases", "UI copy"), each with a
// `data.code` from STORES_ERROR_CODES so the web app can react.
import { ORPCError } from '@orpc/server'
import { formatMoney } from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const READ_ONLY = 'Only the storekeeper, the F&B manager, the GM and finance see stores.'
export const SETUP_ONLY = 'Only the storekeeper, the F&B manager and the GM set up stores.'
export const COUNT_ONLY = 'Only the storekeeper, the F&B manager and supervisors count stores.'
export const CANCEL_ONLY =
  'Only the GM or finance cancels a count waiting for approval, never the person who counted.'
export const OPENING_REASON = 'Give a reason: the hotel is live, so this changes its stock.'
export const LIMIT_ONLY = "Only the owner changes the hotel's count approval limit."

export const noPermission = (message: string) => make('FORBIDDEN', 'FORBIDDEN', message)

export const storeNotFound = () =>
  make('NOT_FOUND', 'STORE_NOT_FOUND', "We couldn't find that store")
export const storeNameTaken = (name: string) =>
  make('CONFLICT', 'STORE_NAME_TAKEN', `This hotel already has a store called ${name}.`, {
    field: 'name',
  })
export const storeArchived = (name: string) =>
  make('CONFLICT', 'STORE_ARCHIVED', `${name} is archived.`)
export const storeChanged = () =>
  make('CONFLICT', 'STORE_CHANGED', 'Someone changed this store just now. Look again.')

export const itemNotFound = () =>
  make('NOT_FOUND', 'STOCK_ITEM_NOT_FOUND', "We couldn't find that item")
export const itemNameTaken = (name: string) =>
  make('CONFLICT', 'STOCK_ITEM_NAME_TAKEN', `The group already has an item called ${name}.`, {
    field: 'name',
  })
export const itemArchived = (name: string) =>
  make('CONFLICT', 'STOCK_ITEM_ARCHIVED', `${name} is archived.`)
export const itemChanged = () =>
  make('CONFLICT', 'STOCK_ITEM_CHANGED', 'Someone changed this item just now. Look again.')
export const alreadyInStore = (item: string, store: string) =>
  make('CONFLICT', 'ALREADY_IN_STORE', `${item} is already in ${store}.`)
export const openingSet = () =>
  make('CONFLICT', 'OPENING_SET', 'Opening stock is set. Count the store to correct it.')
// Opening stock fills in what the company's opening balances hold on the stock account, never more
// (ledger/opening.ts): more would be stock the ledger never had.
export const openingOverLedger = (account: string, stores: string, ledger: string) =>
  make(
    'CONFLICT',
    'OPENING_OVER_LEDGER',
    `The stores would hold ${naira(stores)} on ${account}, more than the ledger's ${naira(ledger)} from the opening balances. Check the quantity and cost; if the stock is really there, ask finance about the opening balances.`,
  )
// The account's stores were already past the ledger before this opening stock: adding more can't be
// right until finance has looked at why.
export const stockAlreadyOverLedger = (account: string, stores: string, ledger: string) =>
  make(
    'CONFLICT',
    'OPENING_OVER_LEDGER',
    `The stores already hold ${naira(stores)} on ${account}, more than the ledger's ${naira(ledger)}, before this opening stock. Ask finance to look at ${account} before adding more.`,
  )

export const countNotFound = () =>
  make('NOT_FOUND', 'COUNT_NOT_FOUND', "We couldn't find that count")
export const countEmpty = () => make('BAD_REQUEST', 'COUNT_EMPTY', 'Count at least one item.')
export const countWaiting = (store: string) =>
  make(
    'CONFLICT',
    'COUNT_WAITING',
    `${store} has a count waiting for approval. It needs an answer, or cancelling, before the next count.`,
  )
// The counter can't withdraw their own waiting count: the approver answers or cancels it.
export const countNoWithdraw = () => make('FORBIDDEN', 'COUNT_NO_WITHDRAW', CANCEL_ONLY)
export const openingReason = () =>
  make('BAD_REQUEST', 'REASON_REQUIRED', OPENING_REASON, { field: 'reason' })
export const countNotWaiting = () =>
  make('CONFLICT', 'COUNT_NOT_WAITING', 'This count is no longer waiting for approval.')
export const countStockMoved = (item: string) =>
  make(
    'CONFLICT',
    'COUNT_STOCK_MOVED',
    `${item} has moved since this count. Cancel it and count the store again.`,
  )
export const noApprover = (hotel: string, limit: string) =>
  make(
    'CONFLICT',
    'NO_COUNT_APPROVER',
    `Nobody at ${hotel} with a PIN can approve a count above ${naira(limit)}. Ask the owner to give a GM or finance a PIN.`,
  )
export const idempotencyConflict = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This count was already submitted with other figures.')
