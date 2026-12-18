import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type AdminClient, checkEnableReadiness } from './exam-config-readiness'

const mockGetPools = vi.hoisted(() => vi.fn())
const mockShortfalls = vi.hoisted(() => vi.fn())
vi.mock('@/lib/queries/vfr-rt-pools', () => ({
  getVfrRtPools: mockGetPools,
  vfrRtShortfalls: mockShortfalls,
}))

type Res = { data: unknown; error: { message: string } | null }

function chain(result: Res) {
  return new Proxy(
    {
      // biome-ignore lint/suspicious/noThenProperty: thenable Supabase chain mock
      then: (resolve: (v: unknown) => void) => resolve(result),
    } as Record<string, unknown>,
    {
      get(target, prop) {
        if (prop === 'then') return target.then
        if (prop === 'maybeSingle') return () => Promise.resolve(result)
        return () => chain(result)
      },
    },
  )
}

function client(
  config: Res,
  dists: Res,
  subject: Res = { data: { code: 'AGK' }, error: null },
): AdminClient {
  return {
    from: (table: string) =>
      chain(table === 'exam_configs' ? config : table === 'easa_subjects' ? subject : dists),
  } as unknown as AdminClient
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('checkEnableReadiness', () => {
  it('returns null when distributions sum to total questions', async () => {
    const c = client(
      { data: { id: 'c1', total_questions: 10 }, error: null },
      { data: [{ question_count: 4 }, { question_count: 6 }], error: null },
    )
    expect(await checkEnableReadiness(c, 'o', 's')).toBeNull()
  })
  it('fails when the config read errors', async () => {
    const c = client({ data: null, error: { message: 'x' } }, { data: [], error: null })
    expect(await checkEnableReadiness(c, 'o', 's')).toEqual({
      success: false,
      error: 'Failed to check exam configuration',
    })
  })
  it('fails when no config exists', async () => {
    const c = client({ data: null, error: null }, { data: [], error: null })
    expect(await checkEnableReadiness(c, 'o', 's')).toEqual({
      success: false,
      error: 'Configure exam parameters before enabling',
    })
  })
  it('fails when the distribution read errors', async () => {
    const c = client(
      { data: { id: 'c1', total_questions: 10 }, error: null },
      { data: null, error: { message: 'x' } },
    )
    expect(await checkEnableReadiness(c, 'o', 's')).toEqual({
      success: false,
      error: 'Failed to check question distribution',
    })
  })
  it('fails with both totals when distribution does not match', async () => {
    const c = client(
      { data: { id: 'c1', total_questions: 10 }, error: null },
      { data: [{ question_count: 4 }], error: null },
    )
    expect(await checkEnableReadiness(c, 'o', 's')).toEqual({
      success: false,
      error: 'Distribution total (4) does not match total questions (10)',
    })
  })
  it('treats null distributions as total 0', async () => {
    const c = client(
      { data: { id: 'c1', total_questions: 3 }, error: null },
      { data: null, error: null },
    )
    expect(await checkEnableReadiness(c, 'o', 's')).toEqual({
      success: false,
      error: 'Distribution total (0) does not match total questions (3)',
    })
  })
})

describe('checkEnableReadiness for the VFR RT subject', () => {
  const RT = { data: { code: 'RT' }, error: null }
  const rtConfig = (parts_config: unknown = {}): Res => ({
    data: { id: 'c1', total_questions: 25, parts_config },
    error: null,
  })

  beforeEach(() => {
    mockGetPools.mockResolvedValue({ total: 25 })
    mockShortfalls.mockReturnValue([])
  })

  it('returns null for a row with no distributions when the pools are full', async () => {
    const c = client(rtConfig(), { data: [], error: null }, RT)
    expect(await checkEnableReadiness(c, 'o', 's')).toBeNull()
  })

  it('returns null for a row whose distributions do not match the total when the pools are full', async () => {
    const c = client(rtConfig(), { data: [{ question_count: 4 }], error: null }, RT)
    expect(await checkEnableReadiness(c, 'o', 's')).toBeNull()
  })

  it('checks the pools against the parts stored on the row', async () => {
    const c = client(
      rtConfig({ part1: { count: 20 }, part3: { topic_code: 'P3_X' } }),
      { data: [], error: null },
      RT,
    )
    await checkEnableReadiness(c, 'org-9', 'subj-9')
    expect(mockGetPools).toHaveBeenCalledWith(c, {
      organizationId: 'org-9',
      subjectId: 'subj-9',
      parts: {
        p1: { topicCode: 'P1_ACRONYMS', need: 20 },
        p2: { topicCode: 'P2_DIALOG', need: 9 },
        p3TopicCode: 'P3_X',
      },
    })
  })

  it.each([
    [['Short: Part 1 (P1_ACRONYMS): 5 questions, 8 needed.']],
    [['Short: Part 2 (P2_DIALOG): 0 questions, 9 needed.', 'Topic P3_MC for Part 3 is missing.']],
  ])('fails with the short lines when a pool is short: %j', async (lines) => {
    mockShortfalls.mockReturnValue(lines.map((text) => ({ kind: 'short', text })))
    const c = client(rtConfig(), { data: [], error: null }, RT)
    expect(await checkEnableReadiness(c, 'o', 's')).toEqual({
      success: false,
      error: `Cannot turn on exam mode. ${lines.join(' ')}`,
    })
  })

  it('fails when the stored part settings are invalid', async () => {
    const c = client(rtConfig({ part1: { count: 0 } }), { data: [], error: null }, RT)
    expect(await checkEnableReadiness(c, 'o', 's')).toEqual({
      success: false,
      error: 'The VFR RT part settings saved for this school are not valid.',
    })
  })

  it('fails when the pools cannot be read', async () => {
    mockGetPools.mockResolvedValue(null)
    const c = client(rtConfig(), { data: [], error: null }, RT)
    expect(await checkEnableReadiness(c, 'o', 's')).toEqual({
      success: false,
      error: 'Failed to check VFR RT question pools',
    })
  })

  it('fails with the check text when the subject cannot be read', async () => {
    const c = client(rtConfig(), { data: [], error: null }, { data: null, error: { message: 'x' } })
    expect(await checkEnableReadiness(c, 'o', 's')).toEqual({
      success: false,
      error: 'Failed to check exam configuration',
    })
  })
})
