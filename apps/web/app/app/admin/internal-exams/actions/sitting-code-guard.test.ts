import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkSittingCode } from './sitting-code-guard'

const ORG_ID = '00000000-0000-0000-0000-0000000000aa'

const mockMaybeSingle = vi.hoisted(() => vi.fn())
const mockIs = vi.hoisted(() => vi.fn())

const supabase = {
  from: () => ({
    select: () => ({
      eq: () => ({
        eq: () => ({ is: mockIs.mockReturnValue({ maybeSingle: mockMaybeSingle }) }),
      }),
    }),
  }),
} as unknown as SupabaseClient<Database>

describe('checkSittingCode', () => {
  it('refuses a system void reason on a sitting code, the only path that reaches the legacy RPC', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: {
        sitting_entry_id: 'e1',
        voided_at: null,
        consumed_at: '2026-11-25T10:00:00Z',
        quiz_sessions: { ended_at: null },
      },
      error: null,
    })
    // Without this the row would be voidable: a running attempt is decision 264's exception.
    expect(
      await checkSittingCode(supabase, {
        organizationId: ORG_ID,
        codeId: 'c1',
        reason: 'sitting_closed',
      }),
    ).toEqual({
      ok: false,
      error: 'That reason is reserved for the system — type a different one',
    })
  })

  it('3.16a AC5: refuses attempt_ended_technical, bare or padded, without a lookup', async () => {
    for (const reason of ['attempt_ended_technical', '  attempt_ended_technical  ']) {
      expect(
        await checkSittingCode(supabase, { organizationId: ORG_ID, codeId: 'c1', reason }),
      ).toEqual({
        ok: false,
        error: 'That reason is reserved for the system — type a different one',
      })
    }
  })

  it('refuses a system void reason on a legacy code too, and never looks it up', async () => {
    expect(
      await checkSittingCode(supabase, {
        organizationId: ORG_ID,
        codeId: 'c1',
        reason: 'sitting_closed',
      }),
    ).toEqual({
      ok: false,
      error: 'That reason is reserved for the system — type a different one',
    })
    expect(mockMaybeSingle).not.toHaveBeenCalled()
  })

  // `void_internal_exam_code` reads the code WHERE deleted_at IS NULL and raises `code_not_found`
  // (mig 20260601000003). The guard must not compute a verdict from a row the RPC cannot see.
  // The behaviour itself is pinned in sitting-code-guard.integration.test.ts; a mocked chain can
  // only show the filter is applied.
  it('filters soft-deleted codes out of the lookup, as the RPC does', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: { sitting_entry_id: null, voided_at: null, consumed_at: null, quiz_sessions: null },
      error: null,
    })
    await checkSittingCode(supabase, {
      organizationId: ORG_ID,
      codeId: 'c1',
      reason: 'typed by the admin',
    })
    expect(mockIs).toHaveBeenCalledWith('deleted_at', null)
  })

  it('accepts a free-text reason on a legacy code', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: { sitting_entry_id: null, voided_at: null, consumed_at: null, quiz_sessions: null },
      error: null,
    })
    expect(
      await checkSittingCode(supabase, {
        organizationId: ORG_ID,
        codeId: 'c1',
        reason: 'typed by the admin',
      }),
    ).toEqual({
      ok: true,
    })
  })

  it('does not claim which state a hidden session was in', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: {
        sitting_entry_id: 'e1',
        voided_at: null,
        consumed_at: '2026-11-25T10:00:00Z',
        quiz_sessions: null,
      },
      error: null,
    })
    expect(
      await checkSittingCode(supabase, {
        organizationId: ORG_ID,
        codeId: 'c1',
        reason: 'admin typed reason',
      }),
    ).toEqual({
      ok: false,
      error: 'This attempt is no longer live — there is nothing to void',
    })
  })

  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('fails closed with "Code not found" when no row is visible', async () => {
    mockMaybeSingle.mockResolvedValue({ data: null, error: null })
    expect(
      await checkSittingCode(supabase, {
        organizationId: ORG_ID,
        codeId: 'c1',
        reason: 'admin typed reason',
      }),
    ).toEqual({
      ok: false,
      error: 'Code not found',
    })
  })

  it('returns a generic error on lookup failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockMaybeSingle.mockResolvedValue({ data: null, error: { message: 'boom' } })
    expect(
      await checkSittingCode(supabase, {
        organizationId: ORG_ID,
        codeId: 'c1',
        reason: 'admin typed reason',
      }),
    ).toEqual({
      ok: false,
      error: 'Failed to void internal exam code',
    })
  })

  it('allows a legacy code', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: { sitting_entry_id: null, consumed_at: null, quiz_sessions: null },
      error: null,
    })
    expect(
      await checkSittingCode(supabase, {
        organizationId: ORG_ID,
        codeId: 'c1',
        reason: 'admin typed reason',
      }),
    ).toEqual({
      ok: true,
    })
  })

  it('says the code is already voided rather than naming the sitting', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: {
        sitting_entry_id: 'e1',
        voided_at: '2026-11-25T09:00:00Z',
        consumed_at: null,
        quiz_sessions: null,
      },
      error: null,
    })
    expect(
      await checkSittingCode(supabase, {
        organizationId: ORG_ID,
        codeId: 'c1',
        reason: 'admin typed reason',
      }),
    ).toEqual({
      ok: false,
      error: 'Code is already voided',
    })
  })

  it('names the finished attempt rather than the sitting once the attempt has ended', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: {
        sitting_entry_id: 'e1',
        voided_at: null,
        consumed_at: '2026-11-25T10:00:00Z',
        quiz_sessions: { ended_at: '2026-11-25T11:00:00Z' },
      },
      error: null,
    })
    expect(
      await checkSittingCode(supabase, {
        organizationId: ORG_ID,
        codeId: 'c1',
        reason: 'admin typed reason',
      }),
    ).toEqual({
      ok: false,
      error: 'Cannot void a finished attempt — record is final',
    })
  })

  it('allows a sitting code whose attempt is running', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: {
        sitting_entry_id: 'e1',
        voided_at: null,
        consumed_at: '2026-11-25T10:00:00Z',
        quiz_sessions: { ended_at: null },
      },
      error: null,
    })
    expect(
      await checkSittingCode(supabase, {
        organizationId: ORG_ID,
        codeId: 'c1',
        reason: 'admin typed reason',
      }),
    ).toEqual({
      ok: true,
    })
  })
})
