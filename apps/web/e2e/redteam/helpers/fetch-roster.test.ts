import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { must } from '../../helpers/narrow'
import { fetchFullRoster } from './fetch-roster'

type Row = Record<string, unknown>

function makeRoster(n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ id: `id-${i}`, total_count: n }))
}

/** The one cast in this file: a fake that implements only `rpc`. */
function asClient(rpc: unknown): SupabaseClient {
  return { rpc } as unknown as SupabaseClient
}

function stub(roster: Row[]) {
  const rpc = vi.fn(async (_name: string, args: { p_limit: number; p_offset: number }) => ({
    data: roster.slice(args.p_offset, args.p_offset + args.p_limit),
    error: null as { message: string } | null,
  }))
  return { rpc, client: asClient(rpc) }
}

describe('fetchFullRoster', () => {
  it('pages 250 rows at pageSize 100 with offsets 0/100/200', async () => {
    const fake = stub(makeRoster(250))
    const rows = await fetchFullRoster(fake.client, {}, 100)
    expect(rows).toHaveLength(250)
    expect(fake.rpc).toHaveBeenCalledTimes(3)
    expect(fake.rpc.mock.calls.map((c) => c[1].p_offset)).toEqual([0, 100, 200])
  })

  it('returns [] on an empty first page', async () => {
    expect(await fetchFullRoster(stub([]).client, {}, 100)).toEqual([])
  })

  it('throws on a short page before total_count', async () => {
    const roster = makeRoster(250)
    const rpc = vi.fn(async (_n: string, a: { p_limit: number; p_offset: number }) => ({
      data: a.p_offset === 0 ? roster.slice(0, 100) : [],
      error: null,
    }))
    await expect(fetchFullRoster(asClient(rpc), {}, 100)).rejects.toThrow(/fetched 100 of 250/)
  })

  it('throws on a duplicate id across pages', async () => {
    const roster = makeRoster(150)
    roster[120] = { id: 'id-5', total_count: 150 }
    await expect(fetchFullRoster(stub(roster).client, {}, 100)).rejects.toThrow(
      /duplicate ids across pages/,
    )
  })

  it('throws on non-numeric total_count', async () => {
    const roster = makeRoster(3).map((r) => ({ ...r, total_count: 'x' }))
    await expect(fetchFullRoster(stub(roster).client, {}, 100)).rejects.toThrow(
      /page 0: bad row shape/,
    )
  })

  it('throws on missing total_count', async () => {
    const roster = makeRoster(3).map((r) => ({ id: r.id }))
    await expect(fetchFullRoster(stub(roster).client, {}, 100)).rejects.toThrow(
      /page 0: bad row shape/,
    )
  })

  it('throws when total_count changes between pages', async () => {
    const roster = makeRoster(150).map((r, i) => ({ ...r, total_count: i < 100 ? 150 : 151 }))
    await expect(fetchFullRoster(stub(roster).client, {}, 100)).rejects.toThrow(
      /page 1: total_count changed 150 -> 151/,
    )
  })

  it('throws on rpc error', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'boom' } }))
    await expect(fetchFullRoster(asClient(rpc), {}, 100)).rejects.toThrow(/page 0: boom/)
  })

  it('throws on non-array data', async () => {
    const rpc = vi.fn(async () => ({ data: { id: 'x' }, error: null }))
    await expect(fetchFullRoster(asClient(rpc), {}, 100)).rejects.toThrow(/page 0: bad shape/)
  })

  it('throws on a null row', async () => {
    const rpc = vi.fn(async () => ({ data: [null], error: null }))
    await expect(fetchFullRoster(asClient(rpc), {}, 100)).rejects.toThrow(/page 0: bad row shape/)
  })

  it('stops at MAX_PAGES when total_count is never reached', async () => {
    const rpc = vi.fn(async (_n: string, a: { p_limit: number; p_offset: number }) => ({
      data: [{ id: `id-${a.p_offset}`, total_count: 1e9 }],
      error: null,
    }))
    await expect(fetchFullRoster(asClient(rpc), {}, 1)).rejects.toThrow(/fetched 200 of 1000000000/)
    expect(rpc).toHaveBeenCalledTimes(200)
  })

  it('passes extra.p_status and cannot override paging', async () => {
    const fake = stub(makeRoster(5))
    await fetchFullRoster(fake.client, { p_status: 'active', p_limit: 1, p_offset: 99 }, 100)
    expect(must(fake.rpc.mock.calls[0], 'first rpc call')[1]).toEqual({
      p_status: 'active',
      p_limit: 100,
      p_offset: 0,
    })
  })
})
