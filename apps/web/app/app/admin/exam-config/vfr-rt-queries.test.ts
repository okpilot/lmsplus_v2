import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubjectWithConfig } from './types'

// ---- Mocks ----------------------------------------------------------------

const mockRequireAdmin = vi.hoisted(() => vi.fn())
const mockGetPools = vi.hoisted(() => vi.fn())
const mockShortfalls = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@/lib/queries/vfr-rt-pools', () => ({
  getVfrRtPools: mockGetPools,
  vfrRtShortfalls: mockShortfalls,
}))

import { getVfrRtConfigView } from './vfr-rt-queries'

// ---- Fixtures --------------------------------------------------------------

const ORG = 'org-1'
const subject = (id: string, code: string): SubjectWithConfig => ({
  id,
  code,
  name: code,
  short: code,
  config: null,
  topics: [],
})
const RT = subject('subj-rt', 'RT')
const POOLS = { total: 25 }

type Call = [string, ...unknown[]]

function setup(config: { data: unknown; error: { message: string } | null }) {
  const calls: Call[] = []
  const tables: string[] = []
  const supabase = {
    from: (t: string) => {
      tables.push(t)
      const proxy: unknown = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === 'maybeSingle') return () => Promise.resolve(config)
            return (...args: unknown[]) => {
              calls.push([String(prop), ...args])
              return proxy
            }
          },
        },
      )
      return proxy
    },
  }
  mockRequireAdmin.mockResolvedValue({ supabase, organizationId: ORG })
  return { supabase, calls, tables }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockGetPools.mockResolvedValue(POOLS)
  mockShortfalls.mockReturnValue([])
})

// ---- Tests -----------------------------------------------------------------

describe('getVfrRtConfigView', () => {
  it('returns null and reads nothing when RT is not among the subjects', async () => {
    const s = setup({ data: null, error: null })
    expect(await getVfrRtConfigView([subject('a', '010')])).toBeNull()
    expect(s.tables).toEqual([])
    expect(mockGetPools).not.toHaveBeenCalled()
  })

  it('checks the default parts when the school has no RT row', async () => {
    const short = { kind: 'short', text: 'Short: Part 1 (P1_ACRONYMS): 5 questions, 8 needed.' }
    mockShortfalls.mockReturnValue([short])
    const s = setup({ data: null, error: null })
    const view = await getVfrRtConfigView([subject('a', '010'), RT])
    expect(view).toEqual({
      subjectId: 'subj-rt',
      partsValid: true,
      pools: POOLS,
      shortfalls: [short],
    })
    expect(mockGetPools).toHaveBeenCalledWith(s.supabase, {
      organizationId: ORG,
      subjectId: 'subj-rt',
      parts: {
        p1: { topicCode: 'P1_ACRONYMS', need: 8 },
        p2: { topicCode: 'P2_DIALOG', need: 9 },
        p3TopicCode: 'P3_MC',
      },
    })
  })

  it('reads the row of this organisation and uses its parts_config', async () => {
    const s = setup({ data: { parts_config: { part2: { count: 12 } } }, error: null })
    await getVfrRtConfigView([RT])
    expect(s.tables).toEqual(['exam_configs'])
    expect(s.calls).toContainEqual(['eq', 'organization_id', ORG])
    expect(s.calls).toContainEqual(['eq', 'subject_id', 'subj-rt'])
    expect(s.calls).toContainEqual(['is', 'deleted_at', null])
    expect(mockGetPools).toHaveBeenCalledWith(s.supabase, {
      organizationId: ORG,
      subjectId: 'subj-rt',
      parts: {
        p1: { topicCode: 'P1_ACRONYMS', need: 8 },
        p2: { topicCode: 'P2_DIALOG', need: 12 },
        p3TopicCode: 'P3_MC',
      },
    })
  })

  it('marks invalid parts and reads no pools', async () => {
    setup({ data: { parts_config: { part1: { count: 0 } } }, error: null })
    expect(await getVfrRtConfigView([RT])).toEqual({
      subjectId: 'subj-rt',
      partsValid: false,
      pools: null,
      shortfalls: [],
    })
    expect(mockGetPools).not.toHaveBeenCalled()
  })

  it('returns null and logs when the row cannot be read', async () => {
    setup({ data: null, error: { message: 'boom' } })
    expect(await getVfrRtConfigView([RT])).toBeNull()
    expect(console.error).toHaveBeenCalledTimes(1)
  })

  it('returns null when the pools cannot be read', async () => {
    setup({ data: null, error: null })
    mockGetPools.mockResolvedValue(null)
    expect(await getVfrRtConfigView([RT])).toBeNull()
  })
})
