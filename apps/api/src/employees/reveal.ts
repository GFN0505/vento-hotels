// Show (D54): an employee's whole phone (anyone who reads employees) or bank account number
// (`employee.pay_view`: HR, finance, owner, group admin, with access to all of the employee's
// hotels, as for a bank change). Every other answer has the phone masked and only the account's
// last 4 digits. The employee must be in the caller's group at one of their hotels (else "not
// found", like an unknown id). Each look is audited with the masked value, never
// the whole one, and never cached.
import { maskPhone, type revealEmployeeSchema } from '@vento/shared'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { type Access, can } from '../tenancy/access.ts'
import { findEmployee, requireRead, worksAt } from './context.ts'
import { allHotelsNeeded, employeeNotFound, noPermission, PAY_ONLY } from './errors.ts'
import { open } from './sealed.ts'

export async function revealEmployee(
  db: Pick<Database, 'select' | 'insert'>,
  access: Access,
  input: z.output<typeof revealEmployeeSchema>,
  resHeaders?: Headers,
): Promise<{ value: string }> {
  requireRead(access)
  if (input.which === 'account' && !can(access, 'employee.pay_view')) {
    throw noPermission(PAY_ONLY)
  }
  const { row, hotelIds } = await findEmployee(db, access, input.employeeId)
  // The whole account number, like a bank change, needs every one of the employee's hotels; the
  // phone, any one of them.
  if (input.which === 'account' && !hotelIds.every((id) => worksAt(access, id))) {
    throw allHotelsNeeded(row.fullName)
  }
  const value = input.which === 'account' ? open(row.accountNumberCipher) : row.phone
  if (!value) throw employeeNotFound()
  await recordAudit(db, access, {
    action: input.which === 'account' ? 'employee.bank_viewed' : 'employee.phone_viewed',
    entityType: 'employee',
    entityId: row.id,
    after:
      input.which === 'account'
        ? { name: row.fullName, bankName: row.bankName, last4: row.accountLast4 }
        : { name: row.fullName, phone: maskPhone(row.phone) },
  })
  resHeaders?.set('cache-control', 'no-store')
  return { value }
}
