import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
const mockNotFound = vi.hoisted(() => vi.fn())
const mockRedirect = vi.hoisted(() => vi.fn())

vi.mock('./staff-or-load-failure', () => ({ staffOrLoadFailure: mockStaff }))
vi.mock('next/navigation', () => ({ notFound: mockNotFound, redirect: mockRedirect }))

import { getIncidents } from './incidents-query'
import { LoadFailure } from './load-failure'

const SID = '00000000-0000-4000-a000-0000000000a1'

function rpcRow(i: number, over: Record<string, unknown> = {}, total = 1) {
  return {
    id: `i-${i}`,
    category: 'disturbance',
    incident_text: `text ${i}`,
    author_id: 'u-1',
    author_name: 'Ann Instructor',
    created_at: '2026-11-20T09:41:07Z',
    edited_at: null,
    edited_by_name: null,
    total_count: total,
    ...over,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockStaff.mockResolvedValue({ supabase: { rpc: mockRpc }, organizationId: 'o', userId: 'u' })
  mockNotFound.mockImplementation(() => {
    throw new Error('NEXT_NOT_FOUND')
  })
  mockRedirect.mockImplementation((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`)
  })
})

describe('getIncidents (B6)', () => {
  it('calls list_sitting_incidents with { p_sitting_id }', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    await getIncidents(SID)
    expect(mockRpc).toHaveBeenCalledWith('list_sitting_incidents', { p_sitting_id: SID })
  })

  it('maps rows to camelCase, incident_text to text, and a missing edit to null', async () => {
    mockRpc.mockResolvedValue({
      data: [
        rpcRow(1, {}, 2),
        rpcRow(
          2,
          { category: 'technical', edited_at: '2026-11-20T10:00:00Z', edited_by_name: 'Bob Admin' },
          2,
        ),
      ],
      error: null,
    })
    expect(await getIncidents(SID)).toEqual({
      rows: [
        {
          id: 'i-1',
          category: 'disturbance',
          text: 'text 1',
          authorId: 'u-1',
          authorName: 'Ann Instructor',
          createdAt: '2026-11-20T09:41:07Z',
          editedAt: null,
          editedByName: null,
        },
        {
          id: 'i-2',
          category: 'technical',
          text: 'text 2',
          authorId: 'u-1',
          authorName: 'Ann Instructor',
          createdAt: '2026-11-20T09:41:07Z',
          editedAt: '2026-11-20T10:00:00Z',
          editedByName: 'Bob Admin',
        },
      ],
      totalCount: 2,
    })
  })

  it('treats undefined edited_at / edited_by_name as null', async () => {
    const { edited_at: _a, edited_by_name: _b, ...bare } = rpcRow(1)
    mockRpc.mockResolvedValue({ data: [bare], error: null })
    const { rows } = await getIncidents(SID)
    expect(rows[0]?.editedAt).toBeNull()
    expect(rows[0]?.editedByName).toBeNull()
  })

  it('returns totalCount 0 and no rows for an empty result', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    expect(await getIncidents(SID)).toEqual({ rows: [], totalCount: 0 })
  })

  it('keeps the first 50 of a 500-row result in RPC order; totalCount is total_count', async () => {
    const data = Array.from({ length: 500 }, (_, i) => rpcRow(i, {}, 620))
    mockRpc.mockResolvedValue({ data, error: null })
    const r = await getIncidents(SID)
    expect(r.rows).toHaveLength(50)
    expect(r.rows.map((x) => x.id)).toEqual(Array.from({ length: 50 }, (_, i) => `i-${i}`))
    expect(r.totalCount).toBe(620)
  })

  it('throws on an unknown category', async () => {
    mockRpc.mockResolvedValue({ data: [rpcRow(1, { category: 'fire' })], error: null })
    await expect(getIncidents(SID)).rejects.toThrow()
  })

  it('turns an RPC error into a LoadFailure and logs the raw message', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'pg: secret detail' } })
    const err = await getIncidents(SID).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LoadFailure)
    expect((err as Error).message).not.toContain('secret')
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain('secret detail')
  })
})

describe('getIncidents payload bound (B21)', () => {
  it('keeps 50 rows of 1000-char text under 65 000 serialized characters', async () => {
    const data = Array.from({ length: 500 }, (_, i) =>
      rpcRow(i, { incident_text: 'x'.repeat(1000) }, 500),
    )
    mockRpc.mockResolvedValue({ data, error: null })
    const { rows } = await getIncidents(SID)
    expect(rows).toHaveLength(50)
    expect(JSON.stringify(rows).length).toBeLessThanOrEqual(65_000)
  })
})
