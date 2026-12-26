import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const mockFrom = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())

const mockRequireAdmin = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/require-admin', () => ({
  requireAdmin: mockRequireAdmin,
}))

// ---- Subject under test ---------------------------------------------------

import { getSyllabusTree } from './queries'

// ---- Helpers ---------------------------------------------------------------

/**
 * For the three queries that end in .order('sort_order').
 * select() returns the chain, order() resolves the promise.
 */
function makeOrderedChain(data: unknown[]) {
  const chain = {
    select: vi.fn(),
    is: vi.fn(),
    order: vi.fn().mockResolvedValue({ data, error: null }),
  }
  chain.select.mockReturnValue(chain)
  chain.is.mockReturnValue(chain)
  return chain
}

/**
 * Mock all four DB calls for a full tree fetch.
 * subjects/topics/subtopics use ordered chains; question counts come from the RPC.
 */
function mockAllFrom(
  subjects: unknown[],
  topics: unknown[],
  subtopics: unknown[],
  countRows: unknown[],
) {
  mockFrom
    .mockReturnValueOnce(makeOrderedChain(subjects))
    .mockReturnValueOnce(makeOrderedChain(topics))
    .mockReturnValueOnce(makeOrderedChain(subtopics))
  mockRpc.mockResolvedValue({ data: countRows, error: null })
  mockRequireAdmin.mockResolvedValue({
    supabase: { from: mockFrom, rpc: mockRpc },
    userId: 'admin-1',
    organizationId: 'org-1',
  })
}

/** The columns of the one `select` call, in alphabetical order. */
function columnsOf(select: ReturnType<typeof vi.fn>) {
  const [[list]] = select.mock.calls as [[string | undefined]]
  return list
    ?.split(',')
    .map((column) => column.trim())
    .sort()
}

// ---- Tests ----------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

describe('getSyllabusTree', () => {
  it('returns an empty tree when the DB has no subjects', async () => {
    mockAllFrom([], [], [], [])

    const tree = await getSyllabusTree()

    expect(tree).toEqual([])
  })

  it('asks for only the columns of a subject, a topic and a subtopic', async () => {
    const chains = [makeOrderedChain([]), makeOrderedChain([]), makeOrderedChain([])]
    for (const chain of chains) mockFrom.mockReturnValueOnce(chain)
    mockRpc.mockResolvedValue({ data: [], error: null })
    mockRequireAdmin.mockResolvedValue({
      supabase: { from: mockFrom, rpc: mockRpc },
      userId: 'admin-1',
      organizationId: 'org-1',
    })

    await getSyllabusTree()

    expect(mockFrom.mock.calls).toEqual([['easa_subjects'], ['easa_topics'], ['easa_subtopics']])
    expect(chains.map((chain) => columnsOf(chain.select))).toEqual([
      ['code', 'id', 'name', 'short', 'sort_order'],
      ['code', 'id', 'name', 'sort_order', 'subject_id'],
      ['code', 'id', 'name', 'sort_order', 'topic_id'],
    ])
  })

  it('builds a nested tree with correct question counts', async () => {
    const subjects = [{ id: 's1', code: '010', name: 'Air Law', short: 'AL', sort_order: 1 }]
    const topics = [{ id: 't1', subject_id: 's1', code: '010-01', name: 'ICAO', sort_order: 1 }]
    const subtopics = [
      { id: 'st1', topic_id: 't1', code: '010-01-01', name: 'Aims', sort_order: 1 },
    ]
    // 2 questions grouped at (s1, t1, st1) + 1 question with only a subject ref
    const countRows = [
      { subject_id: 's1', topic_id: 't1', subtopic_id: 'st1', n: 2 },
      { subject_id: 's1', topic_id: null, subtopic_id: null, n: 1 },
    ]

    mockAllFrom(subjects, topics, subtopics, countRows)

    const tree = await getSyllabusTree()

    expect(mockRpc).toHaveBeenCalledWith('get_question_counts')
    expect(tree).toHaveLength(1)
    // Length asserted above — safe to access [0]
    const subject = tree[0]!
    expect(subject.id).toBe('s1')
    expect(subject.questionCount).toBe(3)
    expect(subject.topics).toHaveLength(1)

    const topic = subject.topics[0]!
    expect(topic.id).toBe('t1')
    expect(topic.questionCount).toBe(2)
    expect(topic.subtopics).toHaveLength(1)

    const subtopic = topic.subtopics[0]!
    expect(subtopic.id).toBe('st1')
    expect(subtopic.questionCount).toBe(2)
  })

  it('assigns zero question counts when no questions reference a node', async () => {
    const subjects = [{ id: 's1', code: '010', name: 'Air Law', short: 'AL', sort_order: 1 }]
    const topics = [{ id: 't1', subject_id: 's1', code: '010-01', name: 'ICAO', sort_order: 1 }]
    const subtopics = [
      { id: 'st1', topic_id: 't1', code: '010-01-01', name: 'Aims', sort_order: 1 },
    ]

    mockAllFrom(subjects, topics, subtopics, [])

    const tree = await getSyllabusTree()

    expect(tree[0]!.questionCount).toBe(0)
    expect(tree[0]!.topics[0]!.questionCount).toBe(0)
    expect(tree[0]!.topics[0]!.subtopics[0]!.questionCount).toBe(0)
  })

  it('only nests topics under their own subject', async () => {
    const subjects = [
      { id: 's1', code: '010', name: 'Air Law', short: 'AL', sort_order: 1 },
      { id: 's2', code: '020', name: 'Aircraft', short: 'AC', sort_order: 2 },
    ]
    const topics = [
      { id: 't1', subject_id: 's1', code: '010-01', name: 'ICAO', sort_order: 1 },
      { id: 't2', subject_id: 's2', code: '020-01', name: 'Airframe', sort_order: 1 },
    ]

    mockAllFrom(subjects, topics, [], [])

    const tree = await getSyllabusTree()

    expect(tree[0]!.topics).toHaveLength(1)
    expect(tree[0]!.topics[0]!.id).toBe('t1')
    expect(tree[1]!.topics).toHaveLength(1)
    expect(tree[1]!.topics[0]!.id).toBe('t2')
  })

  it('returns subjects with empty topics array when there are no topics', async () => {
    const subjects = [{ id: 's1', code: '010', name: 'Air Law', short: 'AL', sort_order: 1 }]

    mockAllFrom(subjects, [], [], [])

    const tree = await getSyllabusTree()

    expect(tree[0]!.topics).toEqual([])
  })

  it('gracefully handles null DB responses by defaulting to empty arrays', async () => {
    // Simulate Supabase returning null data (e.g., RLS policy filters out all rows)
    const makeNullOrderedChain = () => {
      const chain = {
        select: vi.fn(),
        is: vi.fn(),
        order: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
      chain.select.mockReturnValue(chain)
      chain.is.mockReturnValue(chain)
      return chain
    }

    mockFrom
      .mockReturnValueOnce(makeNullOrderedChain())
      .mockReturnValueOnce(makeNullOrderedChain())
      .mockReturnValueOnce(makeNullOrderedChain())
    mockRpc.mockResolvedValue({ data: null, error: null })
    mockRequireAdmin.mockResolvedValue({
      supabase: { from: mockFrom, rpc: mockRpc },
      userId: 'admin-1',
      organizationId: 'org-1',
    })

    const tree = await getSyllabusTree()

    expect(tree).toEqual([])
  })

  it('throws a sanitized message and logs the raw DB error when a query fails', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      // subjects query returns an error; the other three are healthy
      const errorChain = {
        select: vi.fn(),
        is: vi.fn(),
        order: vi.fn().mockResolvedValue({ data: null, error: { message: 'connection refused' } }),
      }
      errorChain.select.mockReturnValue(errorChain)
      errorChain.is.mockReturnValue(errorChain)

      mockFrom
        .mockReturnValueOnce(errorChain)
        .mockReturnValueOnce(makeOrderedChain([]))
        .mockReturnValueOnce(makeOrderedChain([]))
      mockRpc.mockResolvedValue({ data: [], error: null })
      mockRequireAdmin.mockResolvedValue({
        supabase: { from: mockFrom, rpc: mockRpc },
        userId: 'admin-1',
        organizationId: 'org-1',
      })

      await expect(getSyllabusTree()).rejects.toThrow('Failed to load syllabus tree')
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        '[getSyllabusTree] DB error:',
        'connection refused',
      )
    } finally {
      consoleErrorSpy.mockRestore()
    }
  })

  it('coerces string wire value for n to number in question counts', async () => {
    // PostgREST serialises BIGINT/NUMERIC as JSON strings.
    const subjects = [{ id: 's1', code: '010', name: 'Air Law', short: 'AL', sort_order: 1 }]
    const topics = [{ id: 't1', subject_id: 's1', code: '010-01', name: 'ICAO', sort_order: 1 }]
    const subtopics = [
      { id: 'st1', topic_id: 't1', code: '010-01-01', name: 'Aims', sort_order: 1 },
    ]
    // Simulate PostgREST returning n as a string '5'
    const countRows = [{ subject_id: 's1', topic_id: 't1', subtopic_id: 'st1', n: '5' }]

    mockAllFrom(subjects, topics, subtopics, countRows)

    const tree = await getSyllabusTree()

    expect(tree[0]!.questionCount).toBe(5)
    expect(typeof tree[0]!.questionCount).toBe('number')
    expect(tree[0]!.topics[0]!.questionCount).toBe(5)
    expect(tree[0]!.topics[0]!.subtopics[0]!.questionCount).toBe(5)
  })

  it('accumulates multiple string count rows by numeric addition, not string concat', async () => {
    const subjects = [{ id: 's1', code: '010', name: 'Air Law', short: 'AL', sort_order: 1 }]
    const countRows = [
      { subject_id: 's1', topic_id: null, subtopic_id: null, n: '3' },
      { subject_id: 's1', topic_id: null, subtopic_id: null, n: '2' },
    ]

    mockAllFrom(subjects, [], [], countRows)

    const tree = await getSyllabusTree()

    expect(tree[0]!.questionCount).toBe(5)
  })

  it('reflects the full question count when the bank exceeds the PostgREST 1000-row cap', async () => {
    const subjects = [
      { id: 's1', code: '010', name: 'Air Law', short: 'AL', sort_order: 1 },
      { id: 's2', code: '020', name: 'Aircraft', short: 'AC', sort_order: 2 },
    ]
    const topics = [
      { id: 't1', subject_id: 's1', code: '010-01', name: 'ICAO', sort_order: 1 },
      { id: 't2', subject_id: 's2', code: '020-01', name: 'Airframe', sort_order: 1 },
    ]
    const subtopics = [
      { id: 'st1', topic_id: 't1', code: '010-01-01', name: 'Aims', sort_order: 1 },
      { id: 'st2', topic_id: 't2', code: '020-01-01', name: 'Frame', sort_order: 1 },
    ]
    const countRows = [
      { subject_id: 's1', topic_id: 't1', subtopic_id: 'st1', n: 800 },
      { subject_id: 's2', topic_id: 't2', subtopic_id: 'st2', n: 900 },
    ]

    mockAllFrom(subjects, topics, subtopics, countRows)

    const tree = await getSyllabusTree()

    expect(tree[0]!.questionCount).toBe(800)
    expect(tree[0]!.topics[0]!.questionCount).toBe(800)
    expect(tree[0]!.topics[0]!.subtopics[0]!.questionCount).toBe(800)
    expect(tree[1]!.questionCount).toBe(900)
    expect(tree[1]!.topics[0]!.questionCount).toBe(900)
    expect(tree[1]!.topics[0]!.subtopics[0]!.questionCount).toBe(900)
  })

  it('does not read the syllabus tree when the caller fails the admin check', async () => {
    // Asserts the read never ISSUES, not merely that it returns nothing.
    mockRequireAdmin.mockRejectedValueOnce(new Error('NEXT_REDIRECT:/app/dashboard'))

    await expect(getSyllabusTree()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })
})
