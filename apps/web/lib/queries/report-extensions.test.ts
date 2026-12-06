import { describe, expect, it, vi } from 'vitest'
import { fetchReportExtensions, loadReportExtensions, toReportExtension } from './report-extensions'

const SESS = '00000000-0000-4000-a000-0000000000b2'
const ROW = (o: Record<string, unknown> = {}) => ({
  id: 'e1',
  added_seconds: 300,
  reason: 'Fire alarm',
  granted_by_name: 'Ivy Invigilator',
  created_at: '2026-12-03T09:05:00Z',
  ...o,
})

function client(result: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn().mockResolvedValue(result)
  return { rpc, supabase: { rpc } as unknown as Parameters<typeof fetchReportExtensions>[0] }
}

describe('toReportExtension', () => {
  it('converts 300 seconds to 5 minutes and carries the other fields', () => {
    expect(toReportExtension(ROW())).toEqual({
      id: 'e1',
      addedMinutes: 5,
      grantedByName: 'Ivy Invigilator',
      grantedAt: '2026-12-03T09:05:00Z',
      reason: 'Fire alarm',
    })
  })

  it('converts 900 seconds to 15 minutes', () => {
    expect(toReportExtension(ROW({ added_seconds: 900 })).addedMinutes).toBe(15)
  })
})

describe('fetchReportExtensions', () => {
  it('maps the rows in the order the RPC returns them', async () => {
    const { rpc, supabase } = client({
      data: [ROW(), ROW({ id: 'e2', added_seconds: 600, reason: 'Desk fault' })],
      error: null,
    })
    const r = await fetchReportExtensions(supabase, SESS)
    expect(r.error).toBeNull()
    expect(r.data.map((e) => [e.id, e.addedMinutes])).toEqual([
      ['e1', 5],
      ['e2', 10],
    ])
    expect(rpc).toHaveBeenCalledWith('list_invigilation_report_extensions', {
      p_session_id: SESS,
    })
  })

  it('returns an empty list and the error when the RPC fails', async () => {
    const { supabase } = client({ data: null, error: { message: 'sitting_not_found' } })
    expect(await fetchReportExtensions(supabase, SESS)).toEqual({
      data: [],
      error: { message: 'sitting_not_found' },
    })
  })

  it('returns an empty list when the RPC returns no data and no error', async () => {
    const { supabase } = client({ data: null, error: null })
    expect(await fetchReportExtensions(supabase, SESS)).toEqual({ data: [], error: null })
  })
})

describe('loadReportExtensions', () => {
  it('returns the grants as an ok result', async () => {
    const { supabase } = client({ data: [ROW()], error: null })
    const r = await loadReportExtensions(supabase, SESS, 'tag')
    expect(r).toEqual({
      status: 'ok',
      extensions: [
        {
          id: 'e1',
          addedMinutes: 5,
          grantedByName: 'Ivy Invigilator',
          grantedAt: '2026-12-03T09:05:00Z',
          reason: 'Fire alarm',
        },
      ],
    })
  })

  it('returns an ok empty result without logging for a session that is not an invigilated attempt', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { supabase } = client({ data: null, error: { message: 'sitting_not_found' } })
    expect(await loadReportExtensions(supabase, SESS, 'tag')).toEqual({
      status: 'ok',
      extensions: [],
    })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('returns a failed result and logs on any other RPC error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { supabase } = client({ data: null, error: { message: 'boom' } })
    expect(await loadReportExtensions(supabase, SESS, 'tag')).toEqual({ status: 'failed' })
    expect(spy).toHaveBeenCalledWith('[tag] RPC error:', 'boom')
    spy.mockRestore()
  })
})
