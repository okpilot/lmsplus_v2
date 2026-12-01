import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
const mockNotFound = vi.hoisted(() => vi.fn())
const mockRedirect = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))
vi.mock('next/navigation', () => ({ notFound: mockNotFound, redirect: mockRedirect }))

import { LoadFailure } from './load-failure'
import { getRoster, getSitting, listMySittings } from './queries'

const SID = '00000000-0000-4000-a000-0000000000a1'

const ROW = {
  sitting_id: SID,
  scheduled_at: '2026-11-20T09:30:00Z',
  status: 'open',
  mode: 'in_person',
  invigilator_name: 'Ann Instructor',
  candidates: 5,
  entries: 7,
  unstarted_codes: 2,
  running: 3,
  finished: 1,
  total_count: 30,
}

const DETAIL = {
  sitting_id: SID,
  scheduled_at: '2026-11-20T09:30:00Z',
  status: 'scheduled',
  mode: 'remote',
  invigilator_name: 'Ann Instructor',
  permitted_materials: 'Plotter, E6B',
  candidates: 5,
  entries: 7,
  unstarted_codes: 2,
  running: 3,
  finished: 1,
  started_at: null,
  closed_at: null,
  day_ended: false,
  not_due: false,
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireStaff.mockResolvedValue({
    supabase: { rpc: mockRpc },
    organizationId: 'org-1',
    userId: 'u1',
    role: 'instructor',
  })
  mockNotFound.mockImplementation(() => {
    throw new Error('NEXT_NOT_FOUND')
  })
  mockRedirect.mockImplementation((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`)
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('listMySittings RPC call', () => {
  it.each(['today', 'upcoming', 'past'] as const)(
    'uses p_limit 25 and offset (page-1)*25 for %s',
    async (scope) => {
      mockRpc.mockResolvedValue({ data: [ROW], error: null })
      await listMySittings(scope, 2)
      expect(mockRpc).toHaveBeenCalledWith('list_my_invigilation_sittings', {
        p_scope: scope,
        p_limit: 25,
        p_offset: 25,
      })
    },
  )

  it('maps rows to camelCase and returns total_count', async () => {
    mockRpc.mockResolvedValue({ data: [ROW], error: null })
    const r = await listMySittings('past', 1)
    expect(r.totalCount).toBe(30)
    expect(r.rows[0]).toMatchObject({
      id: SID,
      scheduledAt: ROW.scheduled_at,
      status: 'open',
      mode: 'in_person',
      invigilatorName: 'Ann Instructor',
      candidates: 5,
      unstartedCodes: 2,
      running: 3,
      finished: 1,
    })
  })

  it('returns totalCount 0 for an empty result', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    const r = await listMySittings('today', 1)
    expect(r.rows).toEqual([])
    expect(r.totalCount).toBe(0)
  })

  it('throws on an unknown status value', async () => {
    mockRpc.mockResolvedValue({ data: [{ ...ROW, status: 'weird' }], error: null })
    await expect(listMySittings('today', 1)).rejects.toThrow()
  })

  it('throws on an unknown mode value', async () => {
    mockRpc.mockResolvedValue({ data: [{ ...ROW, mode: 'weird' }], error: null })
    await expect(listMySittings('today', 1)).rejects.toThrow()
  })
})

describe('listMySittings page clamp', () => {
  it('refetches page 1 then the last page when the page is past the end', async () => {
    const last = { ...ROW, sitting_id: 'last-row' }
    mockRpc
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [ROW], error: null })
      .mockResolvedValueOnce({ data: [last], error: null })
    const r = await listMySittings('past', 999)
    expect(mockRpc).toHaveBeenNthCalledWith(
      1,
      'list_my_invigilation_sittings',
      expect.objectContaining({ p_offset: 998 * 25 }),
    )
    expect(mockRpc).toHaveBeenNthCalledWith(
      2,
      'list_my_invigilation_sittings',
      expect.objectContaining({ p_offset: 0 }),
    )
    expect(mockRpc).toHaveBeenNthCalledWith(
      3,
      'list_my_invigilation_sittings',
      expect.objectContaining({ p_offset: 25 }),
    )
    expect(r.page).toBe(2)
    expect(r.rows.map((x) => x.id)).toEqual(['last-row'])
    expect(r.totalCount).toBe(30)
  })

  it.each([0, Number.NaN, -1, 1.5])('treats page %s as page 1', async (page) => {
    mockRpc.mockResolvedValue({ data: [ROW], error: null })
    const r = await listMySittings('past', page)
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith(
      'list_my_invigilation_sittings',
      expect.objectContaining({ p_offset: 0 }),
    )
    expect(r.page).toBe(1)
  })

  it('caps a huge page so p_offset stays within int range', async () => {
    mockRpc
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [ROW], error: null })
      .mockResolvedValueOnce({ data: [ROW], error: null })
    const r = await listMySittings('past', 50_000_000_000)
    const first = mockRpc.mock.calls[0]?.[1] as { p_offset: number }
    expect(first.p_offset).toBeLessThanOrEqual(2_147_483_647)
    expect(first.p_offset).toBe(2_147_483_600)
    expect(r.page).toBe(2)
  })

  it('requests offset 25 for Upcoming page 2', async () => {
    mockRpc.mockResolvedValue({ data: [{ ...ROW, total_count: 60 }], error: null })
    const r = await listMySittings('upcoming', 2)
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('list_my_invigilation_sittings', {
      p_scope: 'upcoming',
      p_limit: 25,
      p_offset: 25,
    })
    expect(r.page).toBe(2)
    expect(r.totalCount).toBe(60)
  })

  it('settles on page 1 without looping when the scope is empty and page is 5', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    const r = await listMySittings('past', 5)
    expect(mockRpc.mock.calls.length).toBeLessThanOrEqual(3)
    expect(r.page).toBe(1)
    expect(r.rows).toEqual([])
    expect(r.totalCount).toBe(0)
  })
})

describe('error mapping', () => {
  it('listMySittings: sitting_not_found calls notFound()', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'sitting_not_found' } })
    await expect(listMySittings('today', 1)).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mockNotFound).toHaveBeenCalled()
  })

  it('listMySittings: not_authenticated redirects to /', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'not_authenticated' } })
    await expect(listMySittings('today', 1)).rejects.toThrow('NEXT_REDIRECT:/')
    expect(mockRedirect).toHaveBeenCalledWith('/')
  })

  it('listMySittings: not_staff redirects to /app/dashboard', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'not_staff' } })
    await expect(listMySittings('today', 1)).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })

  it('getSitting: not_staff redirects to /app/dashboard', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'not_staff' } })
    await expect(getSitting(SID)).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
  })

  it('getSitting: not_authenticated redirects to /', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'not_authenticated' } })
    await expect(getSitting(SID)).rejects.toThrow('NEXT_REDIRECT:/')
  })

  it.each(['invalid_input'])(
    'listMySittings: %s logs and throws a generic message',
    async (message) => {
      mockRpc.mockResolvedValue({ data: null, error: { message } })
      const err = await listMySittings('today', 1).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(Error)
      expect((err as Error).message).toMatch(/^Failed to load/)
      expect((err as Error).message).not.toContain(message)
      expect(console.error).toHaveBeenCalledWith(
        expect.stringMatching(/^\[invigilation\]/),
        message,
      )
      expect(mockNotFound).not.toHaveBeenCalled()
    },
  )

  it('getSitting: sitting_not_found calls notFound()', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'sitting_not_found' } })
    await expect(getSitting(SID)).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('getSitting: other errors log and throw a generic message', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'invalid_input' } })
    const err = await getSitting(SID).catch((e: unknown) => e)
    expect((err as Error).message).toMatch(/^Failed to load/)
    expect((err as Error).message).not.toContain('invalid_input')
    expect(console.error).toHaveBeenCalledWith(
      expect.stringMatching(/^\[invigilation\]/),
      'invalid_input',
    )
  })
})

describe('getSitting', () => {
  it('calls get_invigilation_sitting with the id and maps the row', async () => {
    mockRpc.mockResolvedValue({ data: [DETAIL], error: null })
    const s = await getSitting(SID)
    expect(mockRpc).toHaveBeenCalledWith('get_invigilation_sitting', { p_sitting_id: SID })
    expect(s).toMatchObject({
      id: SID,
      scheduledAt: DETAIL.scheduled_at,
      status: 'scheduled',
      mode: 'remote',
      invigilatorName: 'Ann Instructor',
      candidates: 5,
      unstartedCodes: 2,
      running: 3,
      finished: 1,
    })
  })

  it('calls notFound() on an empty result', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    await expect(getSitting(SID)).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mockNotFound).toHaveBeenCalled()
  })
})

const ROSTER_ROW = {
  entry_id: 'e-1',
  user_id: 'u-1',
  full_name: 'Bea Candidate',
  subject_short: 'MET',
  subject_name: 'Meteorology',
  status: 'running',
  session_id: 's-1',
  started_at: '2026-11-20T09:30:00Z',
  total_questions: 40,
  answered_count: 12,
  time_limit_seconds: 3600,
  last_activity: '2026-11-20T09:41:07Z',
  score: null,
  passed: null,
  admitted_at: null,
  id_checked_at: null,
  note_count: 0,
  end_reason: null,
  end_reason_text: null,
  total_count: 501,
}

describe('getRoster', () => {
  it('calls list_invigilation_roster with limit 500 and offset 0', async () => {
    mockRpc.mockResolvedValue({ data: [ROSTER_ROW], error: null })
    await getRoster(SID)
    expect(mockRpc).toHaveBeenCalledWith('list_invigilation_roster', {
      p_sitting_id: SID,
      p_limit: 500,
      p_offset: 0,
    })
  })

  it('maps rows to camelCase and takes totalCount from row 0', async () => {
    mockRpc.mockResolvedValue({
      data: [ROSTER_ROW, { ...ROSTER_ROW, entry_id: 'e-2', total_count: 501 }],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.totalCount).toBe(501)
    expect(r.rows).toHaveLength(2)
    expect(r.rows[0]).toMatchObject({
      entryId: 'e-1',
      name: 'Bea Candidate',
      subjectShort: 'MET',
      status: 'running',
      sessionId: 's-1',
      totalQuestions: 40,
      answeredCount: 12,
      timeLimitSeconds: 3600,
      lastActivity: '2026-11-20T09:41:07Z',
      score: null,
      passed: null,
    })
  })

  it('maps score and passed to null unless the entry is finished', async () => {
    mockRpc.mockResolvedValue({
      data: [
        { ...ROSTER_ROW, status: 'voided_attempt', score: 80, passed: true },
        { ...ROSTER_ROW, entry_id: 'e-2', status: 'finished', score: 80, passed: true },
      ],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.rows[0]).toMatchObject({ score: null, passed: null })
    expect(r.rows[1]).toMatchObject({ score: 80, passed: true })
  })

  it('coerces a NUMERIC string score to a number', async () => {
    mockRpc.mockResolvedValue({
      data: [{ ...ROSTER_ROW, status: 'finished', score: '82.5', passed: true }],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.rows[0]?.score).toBe(82.5)
  })

  it('returns no rows and totalCount 0 for an empty roster', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    expect(await getRoster(SID)).toEqual({ rows: [], totalCount: 0 })
  })

  it('maps started_at to epoch ms, null when absent', async () => {
    mockRpc.mockResolvedValue({
      data: [ROSTER_ROW, { ...ROSTER_ROW, entry_id: 'e-2', started_at: null }],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.rows[0]?.startedAtMs).toBe(Date.parse('2026-11-20T09:30:00Z'))
    expect(r.rows[1]?.startedAtMs).toBeNull()
  })

  it('throws on an unknown status token', async () => {
    mockRpc.mockResolvedValue({ data: [{ ...ROSTER_ROW, status: 'weird' }], error: null })
    await expect(getRoster(SID)).rejects.toThrow()
  })

  it('sitting_not_found calls notFound()', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'sitting_not_found' } })
    await expect(getRoster(SID)).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mockNotFound).toHaveBeenCalled()
  })

  it('other errors log and throw a generic message without the raw text', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'invalid_input' } })
    const err = await getRoster(SID).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).not.toContain('invalid_input')
    expect(console.error).toHaveBeenCalled()
    expect(mockNotFound).not.toHaveBeenCalled()
  })

  it('maps note_count to noteCount, 0 when absent, and exposes no note text (A9)', async () => {
    const { note_count: _n, ...without } = { ...ROSTER_ROW, note_count: 0 }
    mockRpc.mockResolvedValue({
      data: [
        { ...ROSTER_ROW, note_count: 3, note: 'secret note', text: 'secret', notes: ['secret'] },
        { ...without, entry_id: 'e-2' },
      ],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.rows[0]?.noteCount).toBe(3)
    expect(r.rows[1]?.noteCount).toBe(0)
    for (const row of r.rows) {
      for (const k of ['note', 'text', 'notes']) expect(row).not.toHaveProperty(k)
      expect(JSON.stringify(row)).not.toContain('secret')
    }
  })

  it('maps admitted_at to admittedAt, null when absent, and no id_checked_at', async () => {
    const { admitted_at: _a, ...without } = ROSTER_ROW
    mockRpc.mockResolvedValue({
      data: [
        {
          ...ROSTER_ROW,
          admitted_at: '2026-11-20T09:35:00Z',
          id_checked_at: '2026-11-20T09:35:00Z',
          id_checked_by: 'staff-checker',
          admitted_by: 'staff-admitter',
        },
        { ...without, entry_id: 'e-2' },
      ],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.rows[0]?.admittedAt).toBe('2026-11-20T09:35:00Z')
    expect(r.rows[1]?.admittedAt).toBeNull()
    for (const k of ['id_checked_at', 'idCheckedAt', 'id_checked_by', 'admitted_by']) {
      expect(r.rows[0]).not.toHaveProperty(k)
    }
  })

  it('maps no code, question, answer or email key', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          ...ROSTER_ROW,
          code: '123456',
          question_id: 'q-1',
          answer: 'B',
          email: 'bea@example.com',
        },
      ],
      error: null,
    })
    const r = await getRoster(SID)
    const row = r.rows[0] as Record<string, unknown>
    for (const key of ['code', 'question_id', 'questionId', 'answer', 'email']) {
      expect(row).not.toHaveProperty(key)
    }
  })
})

describe('getSitting notDue mapping', () => {
  it.each([true, false])(
    'maps not_due %s to notDue and keeps status/running/unstartedCodes',
    async (notDue) => {
      mockRpc.mockResolvedValue({ data: [{ ...DETAIL, not_due: notDue }], error: null })
      expect(await getSitting(SID)).toMatchObject({
        status: 'scheduled',
        running: 3,
        unstartedCodes: 2,
        notDue,
      })
    },
  )
})

describe('LoadFailure on non-token read errors', () => {
  it.each([
    ['sitting', () => getSitting(SID)],
    ['roster', () => getRoster(SID)],
    ['sittings', () => listMySittings('today', 1)],
  ] as const)(
    '%s rejects with LoadFailure, message unchanged, one console.error',
    async (label, call) => {
      mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
      const err = await call().catch((e: unknown) => e)
      expect(err).toBeInstanceOf(LoadFailure)
      expect((err as Error).message).toBe(`Failed to load ${label}`)
      expect(console.error).toHaveBeenCalledTimes(1)
      expect(console.error).toHaveBeenCalledWith(`[invigilation] ${label}:`, 'boom')
    },
  )

  it('token errors are not LoadFailure', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'sitting_not_found' } })
    const err = await getSitting(SID).catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(LoadFailure)
  })
})
