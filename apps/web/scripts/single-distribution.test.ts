import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { ensureSingleDistribution } from './single-distribution'

type Row = {
  id?: string
  exam_config_id: string
  topic_id: string
  subtopic_id: string | null
  question_count: number
}
type Fail = 'lookup' | 'update' | 'update-no-rows' | 'insert'

const TARGET = { configId: 'cfg', topicId: 'topic', questionCount: 10 }
const MOVED = { exam_config_id: 'cfg', topic_id: 'topic', subtopic_id: null, question_count: 10 }
const OLD = { exam_config_id: 'cfg', topic_id: 'old', subtopic_id: 'sub', question_count: 3 }
const BOOM = { data: null, error: { message: 'boom' } }

/** The database call, faked: one in-memory exam_config_distributions table. */
function fakeDb(initial: Row[], fail?: Fail) {
  const rows = initial.map((r) => ({ ...r }))
  const table = {
    select: () => ({
      eq: async (col: keyof Row, v: string) =>
        fail === 'lookup' ? BOOM : { data: rows.filter((r) => r[col] === v), error: null },
    }),
    update: (values: Partial<Row>) => ({
      eq: (col: keyof Row, v: string) => ({
        select: async () => {
          if (fail === 'update') return BOOM
          const hit = fail === 'update-no-rows' ? [] : rows.filter((r) => r[col] === v)
          for (const r of hit) Object.assign(r, values)
          return { data: hit, error: null }
        },
      }),
    }),
    insert: async (row: Row) => {
      if (fail === 'insert') return BOOM
      rows.push(row)
      return { data: null, error: null }
    },
  }
  return { db: { from: () => table } as unknown as SupabaseClient<Database>, rows }
}

describe('ensureSingleDistribution', () => {
  it('adds a row to a config that has none', async () => {
    const { db, rows } = fakeDb([])
    await ensureSingleDistribution(db, TARGET)
    expect(rows).toEqual([MOVED])
  })

  it('moves the one row to the topic and leaves other configs alone', async () => {
    const other = { ...OLD, id: 'b', exam_config_id: 'cfg-2' }
    const { db, rows } = fakeDb([{ ...OLD, id: 'a' }, other])
    await ensureSingleDistribution(db, TARGET)
    expect(rows).toEqual([{ ...MOVED, id: 'a' }, other])
  })

  const ONE: Row[] = [{ ...OLD, id: 'a' }]
  const TWO: Row[] = [...ONE, { ...OLD, id: 'b' }]

  it.each<[string, Row[], Fail | undefined, string]>([
    ['the config has two rows', TWO, undefined, 'The exam config has 2 distributions.'],
    ['the lookup fails', ONE, 'lookup', 'Distribution lookup: boom'],
    ['the update fails', ONE, 'update', 'Distribution update: boom'],
    ['the update changes no row', ONE, 'update-no-rows', 'no rows updated'],
    ['the insert fails', [], 'insert', 'Distribution insert: boom'],
  ])('stops with an error and changes nothing when %s', async (_name, initial, fail, message) => {
    const { db, rows } = fakeDb(initial, fail)
    await expect(ensureSingleDistribution(db, TARGET)).rejects.toThrow(message)
    expect(rows).toEqual(initial)
  })
})
