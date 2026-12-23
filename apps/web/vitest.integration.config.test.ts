import { describe, expect, it } from 'vitest'
import integrationConfig from './vitest.integration.config'

describe('vitest.integration.config.ts', () => {
  it('runs require-local-database.ts of packages/db as the global setup', () => {
    const globalSetup = integrationConfig.test?.globalSetup
    const list = Array.isArray(globalSetup) ? globalSetup : [globalSetup]
    expect(list.some((p) => typeof p === 'string' && p.endsWith('require-local-database.ts'))).toBe(
      true,
    )
  })
})
