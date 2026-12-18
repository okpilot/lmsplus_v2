import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyEnabled } from './exam-config-write'

type Call = [string, ...unknown[]]
type Result = { data: unknown; error: { message: string } | null }

function client(result: Result) {
  const calls: Call[] = []
  const updates: unknown[] = []
  const proxy: unknown = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(result)
        return (...args: unknown[]) => {
          if (prop === 'update') updates.push(args[0])
          calls.push([String(prop), ...args])
          return proxy
        }
      },
    },
  )
  const from = vi.fn(() => proxy)
  return { supabase: { from } as never, calls, updates, from }
}

const TARGET = { organizationId: 'org-1', subjectId: 'subj-1' }

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('applyEnabled', () => {
  it.each([true, false])(
    'changes only enabled and updated_at when setting enabled=%s',
    async (enabled) => {
      const c = client({ data: [{ id: 'c1' }], error: null })
      const result = await applyEnabled(c.supabase, { ...TARGET, enabled })
      expect(result).toEqual({ success: true })
      expect(c.from).toHaveBeenCalledWith('exam_configs')
      expect(c.updates).toHaveLength(1)
      const payload = c.updates[0] as Record<string, unknown>
      expect(Object.keys(payload).sort()).toEqual(['enabled', 'updated_at'])
      expect(payload.enabled).toBe(enabled)
    },
  )

  it('scopes the update to the organisation, the subject and active rows', async () => {
    const c = client({ data: [{ id: 'c1' }], error: null })
    await applyEnabled(c.supabase, { ...TARGET, enabled: true })
    expect(c.calls).toContainEqual(['eq', 'organization_id', 'org-1'])
    expect(c.calls).toContainEqual(['eq', 'subject_id', 'subj-1'])
    expect(c.calls).toContainEqual(['is', 'deleted_at', null])
  })

  it('returns the generic failure text and logs when the update errors', async () => {
    const c = client({ data: null, error: { message: 'boom' } })
    expect(await applyEnabled(c.supabase, { ...TARGET, enabled: true })).toEqual({
      success: false,
      error: 'Failed to update exam status',
    })
    expect(console.error).toHaveBeenCalledTimes(1)
  })

  it('returns the in-use text when a sitting still uses the subject', async () => {
    const c = client({ data: null, error: { message: 'exam_config_in_use' } })
    const result = await applyEnabled(c.supabase, { ...TARGET, enabled: false })
    expect(result).toEqual({
      success: false,
      error:
        'This exam is used by a scheduled or open sitting. Close or cancel that sitting, or remove this subject from its candidates, before disabling the exam.',
    })
  })

  it('returns "Config not found" when no row matches', async () => {
    const c = client({ data: [], error: null })
    expect(await applyEnabled(c.supabase, { ...TARGET, enabled: true })).toEqual({
      success: false,
      error: 'Config not found',
    })
  })
})
