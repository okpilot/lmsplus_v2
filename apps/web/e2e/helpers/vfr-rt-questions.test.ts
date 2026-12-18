import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VfrRtPool } from '../redteam/helpers/seed-vfr-rt-pool'

const { mockSeedVfrRtPool } = vi.hoisted(() => ({ mockSeedVfrRtPool: vi.fn() }))

vi.mock('../redteam/helpers/seed-vfr-rt-pool', () => ({ seedVfrRtPool: mockSeedVfrRtPool }))

import { seedVfrRtQuestions } from './vfr-rt-questions'

type Call = { method: string; args: unknown[] }
type Result = { data: unknown; error: { message: string } | null }

function buildChain(result: Result, calls: Call[]) {
  const awaitable = {
    // biome-ignore lint/suspicious/noThenProperty: required to make Supabase mock awaitable
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
      Promise.resolve(result).then(resolve, reject),
  }
  return new Proxy(awaitable as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'then') return target.then
      return (...args: unknown[]) => {
        calls.push({ method: String(prop), args })
        return buildChain(result, calls)
      }
    },
  })
}

function setup(result: Result) {
  const calls: Call[] = []
  const tables: string[] = []
  const admin = {
    from: (table: string) => {
      tables.push(table)
      return buildChain(result, calls)
    },
  } as unknown as SupabaseClient
  return { admin, calls, tables }
}

function pool(over: Partial<VfrRtPool>): VfrRtPool {
  return {
    subjectId: 's',
    configId: 'cfg-1',
    configCreated: false,
    saIds: [],
    dfIds: [],
    mcIds: [],
    orderingIds: [],
    diagramIds: [],
    allIds: [],
    ...over,
  }
}

const ARGS = { orgId: 'org-1', adminUserId: 'u-1' }

beforeEach(() => {
  vi.resetAllMocks()
})

describe('seedVfrRtQuestions', () => {
  it('leaves a pre-existing exam_config untouched', async () => {
    mockSeedVfrRtPool.mockResolvedValue(pool({ configCreated: false }))
    const { admin, tables } = setup({ data: [{ id: 'cfg-1' }], error: null })

    await expect(seedVfrRtQuestions({ admin, ...ARGS })).resolves.toBeUndefined()
    expect(tables).toEqual([])
  })

  it('soft-deletes the exam_config the seed created, by id and only while active', async () => {
    mockSeedVfrRtPool.mockResolvedValue(pool({ configCreated: true }))
    const { admin, calls, tables } = setup({ data: [{ id: 'cfg-1' }], error: null })

    await expect(seedVfrRtQuestions({ admin, ...ARGS })).resolves.toBeUndefined()

    expect(tables).toEqual(['exam_configs'])
    expect(calls.find((c) => c.method === 'update')?.args).toEqual([
      { deleted_at: expect.any(String) },
    ])
    expect(calls).toContainEqual({ method: 'eq', args: ['id', 'cfg-1'] })
    expect(calls).toContainEqual({ method: 'is', args: ['deleted_at', null] })
  })

  it('throws when the soft-delete fails', async () => {
    mockSeedVfrRtPool.mockResolvedValue(pool({ configCreated: true }))
    const { admin } = setup({ data: null, error: { message: 'boom' } })

    await expect(seedVfrRtQuestions({ admin, ...ARGS })).rejects.toThrow(
      'seedVfrRtQuestions exam_config: boom',
    )
  })

  it('throws when the soft-delete touches no row', async () => {
    mockSeedVfrRtPool.mockResolvedValue(pool({ configCreated: true }))
    const { admin } = setup({ data: [], error: null })

    await expect(seedVfrRtQuestions({ admin, ...ARGS })).rejects.toThrow(
      'seedVfrRtQuestions: created exam_config vanished',
    )
  })
})
