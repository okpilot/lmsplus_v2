import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetAdminClient } = vi.hoisted(() => ({ mockGetAdminClient: vi.fn() }))

vi.mock('./supabase', () => ({ getAdminClient: mockGetAdminClient }))

import { cleanupE2eDiagramQuestions } from './diagram-question-cleanup'

type Call = { method: string; args: unknown[] }

function buildChain(result: unknown, calls: Call[]): unknown {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then')
          return (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
            Promise.resolve(result).then(resolve, reject)
        return (...args: unknown[]) => {
          calls.push({ method: String(prop), args })
          return buildChain(result, calls)
        }
      },
    },
  )
}

function mockResult(result: unknown) {
  const calls: Call[] = []
  mockGetAdminClient.mockReturnValue(buildChain(result, calls))
  return calls
}

let logSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.resetAllMocks()
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
})

describe('cleanupE2eDiagramQuestions', () => {
  it('soft-deletes only the live marked questions', async () => {
    const calls = mockResult({ data: [{ id: 'q1' }], error: null })

    await cleanupE2eDiagramQuestions()

    expect(calls).toEqual([
      { method: 'from', args: ['questions'] },
      { method: 'update', args: [{ deleted_at: expect.any(String) }] },
      { method: 'like', args: ['question_text', '[E2E_DIAGRAM_MARKER]%'] },
      { method: 'is', args: ['deleted_at', null] },
      { method: 'select', args: ['id'] },
    ])
  })

  it('reports how many questions it removed', async () => {
    mockResult({ data: [{ id: 'q1' }, { id: 'q2' }], error: null })

    await cleanupE2eDiagramQuestions()

    expect(logSpy).toHaveBeenCalledWith('cleanupE2eDiagramQuestions: soft-deleted 2 question(s)')
  })

  it.each([[[]], [null]])('stays silent when no row matches (%j)', async (data) => {
    mockResult({ data, error: null })

    await expect(cleanupE2eDiagramQuestions()).resolves.toBeUndefined()

    expect(logSpy).not.toHaveBeenCalled()
  })

  it('fails when the database reports an error', async () => {
    mockResult({ data: null, error: { message: 'boom' } })

    await expect(cleanupE2eDiagramQuestions()).rejects.toThrow('cleanupE2eDiagramQuestions: boom')
  })
})
