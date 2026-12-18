import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getSubjectCode } from './exam-config-subject'

type Call = [string, ...unknown[]]

function client(result: { data: unknown; error: { message: string } | null }) {
  const calls: Call[] = []
  const tables: string[] = []
  const proxy: unknown = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'maybeSingle') return () => Promise.resolve(result)
        return (...args: unknown[]) => {
          calls.push([String(prop), ...args])
          return proxy
        }
      },
    },
  )
  return {
    supabase: {
      from: (t: string) => {
        tables.push(t)
        return proxy
      },
    } as never,
    calls,
    tables,
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('getSubjectCode', () => {
  it.each(['RT', '010'])('returns the code %s of the subject', async (code) => {
    const c = client({ data: { code }, error: null })
    expect(await getSubjectCode(c.supabase, 'subj-1')).toEqual({ ok: true, code })
    expect(c.tables).toEqual(['easa_subjects'])
    expect(c.calls).toContainEqual(['eq', 'id', 'subj-1'])
  })

  it('returns a null code when the subject does not exist', async () => {
    const c = client({ data: null, error: null })
    expect(await getSubjectCode(c.supabase, 'subj-1')).toEqual({ ok: true, code: null })
  })

  it('reports a read error and logs it', async () => {
    const c = client({ data: null, error: { message: 'boom' } })
    expect(await getSubjectCode(c.supabase, 'subj-1')).toEqual({ ok: false })
    expect(console.error).toHaveBeenCalledTimes(1)
  })
})
