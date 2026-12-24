// The account sheet's form (spec: "Corporate accounts"): values as typed, the checks on save with
// the shared schema's rules, and only what changed for an edit. Credit and terms are set apart, by
// finance (credit-terms-sheet.tsx).
import {
  type AccountDetail,
  accountFieldsSchema,
  type CreateAccountInput,
  normalizeRcNumber,
  normalizeTin,
  type PaysFor,
  type UpdateAccountInput,
} from '@vento/shared'

export type AccountForm = {
  name: string
  tin: string
  rcNumber: string
  billingAddress: string
  contactName: string
  contactPhone: string
  billingEmail: string
  paysFor: PaysFor
}

export type AccountProblems = Partial<Record<keyof AccountForm | 'form', string>>

export const ACCOUNT_FIELDS: readonly (keyof AccountForm)[] = [
  'name',
  'tin',
  'rcNumber',
  'billingAddress',
  'contactName',
  'contactPhone',
  'billingEmail',
]

export function accountForm(account?: AccountDetail): AccountForm {
  return {
    name: account?.name ?? '',
    tin: account?.tin ?? '',
    rcNumber: account?.rcNumber ?? '',
    billingAddress: account?.billingAddress ?? '',
    contactName: account?.contactName ?? '',
    // Never the number on file (privacy gaps): blank keeps it.
    contactPhone: '',
    billingEmail: account?.billingEmail ?? '',
    paysFor: account?.paysFor ?? 'room_nights',
  }
}

// Each field's problem, in the shared schema's words.
export function checkAccount(form: AccountForm): AccountProblems {
  const parsed = accountFieldsSchema.safeParse(form)
  if (parsed.success) return {}
  const problems: AccountProblems = {}
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as keyof AccountForm | undefined
    if (field && !problems[field]) problems[field] = issue.message
  }
  return problems
}

export const fieldProblem = (field: keyof AccountForm) => (value: string) =>
  checkAccount({ ...accountForm(), name: 'Valid name', [field]: value })[field]

export function createInput(form: AccountForm): CreateAccountInput {
  const trimmed = (value: string) => (value.trim() ? value.trim() : undefined)
  return {
    name: form.name.trim(),
    paysFor: form.paysFor,
    ...(trimmed(form.tin) ? { tin: form.tin.trim() } : {}),
    ...(trimmed(form.rcNumber) ? { rcNumber: form.rcNumber.trim() } : {}),
    ...(trimmed(form.billingAddress) ? { billingAddress: form.billingAddress.trim() } : {}),
    ...(trimmed(form.contactName) ? { contactName: form.contactName.trim() } : {}),
    ...(trimmed(form.contactPhone) ? { contactPhone: form.contactPhone.trim() } : {}),
    ...(trimmed(form.billingEmail) ? { billingEmail: form.billingEmail.trim() } : {}),
  }
}

// How a value is stored, to compare an edit with the record (TIN, RC number and phone are
// normalised by the server).
const stored = (field: keyof AccountForm, value: string): string | null => {
  const typed = value.trim()
  if (!typed) return null
  if (field === 'tin') return normalizeTin(typed) ?? typed
  if (field === 'rcNumber') return normalizeRcNumber(typed) ?? typed
  if (field === 'billingEmail') return typed.toLowerCase()
  return typed
}

// Only the fields that changed; an emptied optional field is cleared (null). The contact phone
// starts blank: a typed one replaces it, blank keeps it (privacy gaps).
export function updateInput(account: AccountDetail, form: AccountForm): UpdateAccountInput {
  const input: UpdateAccountInput = { accountId: account.id, version: account.version }
  if (form.name.trim() !== account.name) input.name = form.name.trim()
  if (form.paysFor !== account.paysFor) input.paysFor = form.paysFor
  if (form.contactPhone.trim()) input.contactPhone = form.contactPhone.trim()
  const optional = ['tin', 'rcNumber', 'billingAddress', 'contactName', 'billingEmail'] as const
  for (const field of optional) {
    if (stored(field, form[field]) !== (account[field] ?? null)) {
      input[field] = form[field].trim() || null
    }
  }
  return input
}

export function accountDirty(form: AccountForm, account?: AccountDetail): boolean {
  return JSON.stringify(form) !== JSON.stringify(accountForm(account))
}
