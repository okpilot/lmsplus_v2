import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { startTransition } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  update: vi.fn(),
  gate: { promise: Promise.resolve(), release: () => {} },
}))

vi.mock('@/app/app/_hooks/use-update-search-params', () => ({
  useUpdateSearchParams: () => (updates: Record<string, string | null>) => {
    h.update(updates)
    startTransition(async () => {
      await h.gate.promise
    })
  },
}))

vi.mock('@/components/ui/input', () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
}))

vi.mock('./question-filter-selects', () => ({
  QuestionFilterSelects: (props: {
    tree: SyllabusTree
    subjectId: string
    topicId: string
    onFilterChange: (key: string, value: string | null | undefined) => void
  }) => {
    const topics = props.tree.find((s) => s.id === props.subjectId)?.topics ?? []
    return (
      <div>
        <select
          aria-label="Subject"
          value={props.subjectId}
          onChange={(e) => props.onFilterChange('subjectId', e.target.value)}
        >
          <option value="__all__">All</option>
          {props.tree.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code}
            </option>
          ))}
        </select>
        <select
          aria-label="Topic"
          value={props.topicId}
          onChange={(e) => props.onFilterChange('topicId', e.target.value)}
        >
          <option value="__all__">All</option>
          {topics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.code}
            </option>
          ))}
        </select>
      </div>
    )
  },
}))

import type { SyllabusTree } from '../../syllabus/types'
import { QuestionFiltersBar } from './question-filters'

const topic = (id: string, code: string) => ({
  id,
  code,
  name: code,
  sort_order: 0,
  questionCount: 0,
  subtopics: [],
})
const subject = (id: string, code: string, topics: ReturnType<typeof topic>[]) => ({
  id,
  code,
  name: code,
  short: code,
  sort_order: 0,
  questionCount: 0,
  topics,
})
const TREE: SyllabusTree = [
  subject('s1', 'SUBJ1', [topic('t1', 'T1')]),
  subject('s2', 'SUBJ2', [topic('t2a', 'T2A'), topic('t2b', 'T2B')]),
]

const topicCodes = () =>
  Array.from((screen.getByLabelText('Topic') as HTMLSelectElement).options).map((o) => o.text)

describe('QuestionFiltersBar while the URL update is pending', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    h.gate.promise = new Promise<void>((resolve) => {
      h.gate.release = resolve
    })
  })

  it('shows the picked subject and its topics before the new filters arrive, then settles on the prop', async () => {
    const user = userEvent.setup()
    render(<QuestionFiltersBar tree={TREE} filters={{ subjectId: 's1', topicId: 't1' }} />)
    await user.selectOptions(screen.getByLabelText('Subject'), 's2')
    expect((screen.getByLabelText('Subject') as HTMLSelectElement).value).toBe('s2')
    expect(topicCodes()).toEqual(['All', 'T2A', 'T2B'])
    expect((screen.getByLabelText('Topic') as HTMLSelectElement).value).toBe('__all__')
    await act(async () => {
      h.gate.release()
    })
    expect((screen.getByLabelText('Subject') as HTMLSelectElement).value).toBe('s1')
  })

  it('sends a topic of the newly picked subject when a topic is picked while the subject is pending', async () => {
    const user = userEvent.setup()
    render(<QuestionFiltersBar tree={TREE} filters={{ subjectId: 's1', topicId: 't1' }} />)
    await user.selectOptions(screen.getByLabelText('Subject'), 's2')
    await user.selectOptions(screen.getByLabelText('Topic'), 't2b')
    expect(h.update).toHaveBeenLastCalledWith({ page: null, topicId: 't2b', subtopicId: null })
    expect((screen.getByLabelText('Subject') as HTMLSelectElement).value).toBe('s2')
    expect((screen.getByLabelText('Topic') as HTMLSelectElement).value).toBe('t2b')
  })
})
