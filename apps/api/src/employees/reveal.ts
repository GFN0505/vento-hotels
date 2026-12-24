// Show (D54, privacy gaps): an employee's whole phone (anyone who reads employees), or bank account,
// tax ID, pension or NHF number (`employee.pay_view`: HR, finance, owner, group admin, with access
// to all of the employee's hotels, as for a bank change). Every other answer has the phone masked
// and only the last 4 of the others. The employee must be in the caller's group at one of their
// hotels (else "not found", like an unknown id). Each look is audited with the masked value, never
// the whole one, and never cached.
import { type EmployeeRevealField, maskPhone, type revealEmployeeSchema } from '@vento/shared'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { takeReveal } from '../privacy/reveal-limit.ts'
import { type Access, can } from '../tenancy/access.ts'
import { type EmployeeRow, findEmployee, requireRead, worksAt } from './context.ts'
import { allHotelsNeeded, employeeNotFound, noPermission, PAY_ONLY } from './errors.ts'
import { maskedPlain, open } from './sealed.ts'

type Sealed = Exclude<EmployeeRevealField, 'phone' | 'account'>
const SEALED: Record<Sealed, 'taxIdCipher' | 'pensionNumberCipher' | 'nhfNumberCipher'> = {
  taxId: 'taxIdCipher',
  pensionNumber: 'pensionNumberCipher',
  nhfNumber: 'nhfNumberCipher',
}

function wholeValue(row: EmployeeRow, which: EmployeeRevealField): string | null {
  if (which === 'phone') return row.phone
  if (which === 'account') return open(row.accountNumberCipher)
  return open(row[SEALED[which]])
}

// What the audit event keeps: whose, which number and its masked form.
function auditOf(row: EmployeeRow, which: EmployeeRevealField, value: string) {
  if (which === 'phone') {
    return {
      action: 'employee.phone_viewed',
      after: { name: row.fullName, phone: maskPhone(value) },
    }
  }
  if (which === 'account') {
    return {
      action: 'employee.bank_viewed',
      after: { name: row.fullName, bankName: row.bankName, last4: row.accountLast4 },
    }
  }
  return {
    action: 'employee.statutory_viewed',
    after: { name: row.fullName, field: which, masked: maskedPlain(value) },
  }
}

export async function revealEmployee(
  db: Pick<Database, 'select' | 'insert' | 'delete'>,
  access: Access,
  input: z.output<typeof revealEmployeeSchema>,
  resHeaders?: Headers,
): Promise<{ value: string }> {
  requireRead(access)
  const payDetail = input.which !== 'phone'
  if (payDetail && !can(access, 'employee.pay_view')) throw noPermission(PAY_ONLY)
  // Counted after the permission check: a refused permission doesn't use up a try.
  await takeReveal(db, access)
  const { row, hotelIds } = await findEmployee(db, access, input.employeeId)
  // Pay details, like a bank change, need every one of the employee's hotels; the phone, any one.
  if (payDetail && !hotelIds.every((id) => worksAt(access, id))) {
    throw allHotelsNeeded(row.fullName)
  }
  const value = wholeValue(row, input.which)
  if (!value) throw employeeNotFound()
  await recordAudit(db, access, {
    ...auditOf(row, input.which, value),
    entityType: 'employee',
    entityId: row.id,
  })
  resHeaders?.set('cache-control', 'no-store')
  return { value }
}
