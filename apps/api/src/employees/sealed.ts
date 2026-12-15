// Employees' tax ID, pension and NHF numbers and bank account number are encrypted at rest with the
// guest ID number key (decision 0031, CLAUDE.md rule 14): nothing in the database reads them without
// it. The account's last 4 digits stay in the clear for the list and the masked bank; whole numbers
// are opened only for `employee.pay_view` readers and to tell a real change from the same number.
import { maskTail } from '@vento/shared'
import { decryptId, encryptId } from '../guests/registration/crypto.ts'

export type SealedNumbers = {
  taxIdCipher: string | null
  pensionNumberCipher: string | null
  nhfNumberCipher: string | null
}

export const seal = (plain: string | null): string | null => (plain ? encryptId(plain) : null)
export const open = (cipher: string | null): string | null => (cipher ? decryptId(cipher) : null)

// Last 4 digits for an audit event or a preview, from a whole number or its cipher.
export const maskedPlain = (plain: string | null): string | null => (plain ? maskTail(plain) : null)
export const maskedCipher = (cipher: string | null): string | null => maskedPlain(open(cipher))

export function sealStatutory(plain: {
  taxId: string | null
  pensionNumber: string | null
  nhfNumber: string | null
}): SealedNumbers {
  return {
    taxIdCipher: seal(plain.taxId),
    pensionNumberCipher: seal(plain.pensionNumber),
    nhfNumberCipher: seal(plain.nhfNumber),
  }
}

export function sealAccount(accountNumber: string | null): {
  accountNumberCipher: string | null
  accountLast4: string | null
} {
  return {
    accountNumberCipher: seal(accountNumber),
    accountLast4: accountNumber ? accountNumber.slice(-4) : null,
  }
}
