import type { Health } from '@vento/shared'
import { type CheckResult, checkPostgres, checkStorage } from '../infra/checks.ts'

export type HealthCheck = () => Promise<Health>

export function healthCheck(config: {
  databaseUrl: string
  s3Endpoint: string
  jobs?: { healthy: () => { ok: true; detail: string } | { ok: false; error: string } } | undefined
  migrations?: (() => Promise<CheckResult>) | undefined
}): HealthCheck {
  return async () => {
    const [database, storage, migrations] = await Promise.all([
      checkPostgres(config.databaseUrl),
      checkStorage(config.s3Endpoint),
      config.migrations?.(),
    ])
    const jobs = config.jobs?.healthy()
    const ok = database.ok && storage.ok && (jobs?.ok ?? true) && (migrations?.ok ?? true)
    return {
      status: ok ? 'ok' : 'degraded',
      checks: {
        database,
        storage,
        ...(migrations ? { migrations } : {}),
        ...(jobs ? { jobs } : {}),
      },
      checkedAt: new Date().toISOString(),
    }
  }
}
