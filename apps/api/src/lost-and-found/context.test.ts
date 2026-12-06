// Managing found items needs a personal sign-in: a shared device's PIN session can log them (the
// attendant's phone) but not record them returned or disposed.
import { DEFAULT_MATRIX, PERMISSION_KEYS } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { Access } from '../tenancy/access.ts'
import { requireLog, requireManage, requirePersonal } from './context.ts'

const supervisor = (deviceId: string | null): Access => ({
  organizationId: 'org',
  userId: 'user',
  userName: 'Grace Akpan',
  memberId: 'member',
  role: 'housekeeping_supervisor',
  allProperties: false,
  propertyIds: ['vi'],
  rules: Object.fromEntries(
    PERMISSION_KEYS.map((key) => [
      key,
      DEFAULT_MATRIX.housekeeping_supervisor[key] ?? { allowed: false, limit: null },
    ]),
  ) as Access['rules'],
  features: ['housekeeping'],
  deviceId,
})

describe('lost and found access', () => {
  it('lets a PIN session log but not manage', () => {
    expect(() => requireLog(supervisor('device'))).not.toThrow()
    expect(() => requireManage(supervisor(null))).not.toThrow()
    expect(() => requireManage(supervisor('device'))).toThrow(/own sign-in/)
    // An ID document's photo, too.
    expect(() => requirePersonal(supervisor('device'))).toThrow(/own sign-in/)
    expect(() => requirePersonal(supervisor(null))).not.toThrow()
  })
})
