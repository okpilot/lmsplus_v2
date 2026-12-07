import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./topic-tree', () => ({
  TopicTree: ({ showCode }: { showCode?: boolean }) => (
    <div data-testid="topic-tree" data-show-code={String(showCode)} />
  ),
}))

import { TopicTreeColumn } from './topic-tree-column'

const SUBJECT_ID = 'sub-1'
const TOPIC = { id: 't1', code: '050-01', name: 'Atmosphere', questionCount: 10, subtopics: [] }

function buildTopicTree(overrides: Record<string, unknown> = {}) {
  return {
    topics: [TOPIC],
    checkedTopics: new Set<string>(),
    checkedSubtopics: new Set<string>(),
    allSelected: false,
    isPending: false,
    totalQuestions: 10,
    selectedQuestionCount: 10,
    topicsFailed: false,
    retryTopics: vi.fn(),
    toggleTopic: vi.fn(),
    toggleSubtopic: vi.fn(),
    selectAll: vi.fn(),
    ...overrides,
  }
}

function renderColumn(
  topicTree: ReturnType<typeof buildTopicTree>,
  extra: { hidden?: boolean; showCode?: boolean } = {},
) {
  return render(
    <TopicTreeColumn
      topicTree={topicTree as unknown as Parameters<typeof TopicTreeColumn>[0]['topicTree']}
      subjectId={SUBJECT_ID}
      filteredByTopic={null}
      filteredBySubtopic={null}
      {...extra}
    />,
  )
}

describe('TopicTreeColumn', () => {
  it('renders nothing when hidden, even if topics failed', () => {
    const { container } = renderColumn(buildTopicTree({ topicsFailed: true }), { hidden: true })
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the failure alert and retries the given subject when topics failed', async () => {
    const retryTopics = vi.fn()
    renderColumn(buildTopicTree({ topicsFailed: true, topics: [], retryTopics }))

    expect(screen.getByRole('alert')).toHaveTextContent('Topics could not be loaded.')
    expect(screen.queryByTestId('topic-tree')).not.toBeInTheDocument()
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: 'Try again' }))
    expect(retryTopics).toHaveBeenCalledWith(SUBJECT_ID)
  })

  it('shows a disabled Retrying… button while the retry is pending', () => {
    renderColumn(buildTopicTree({ topicsFailed: true, topics: [], isPending: true }))
    expect(screen.getByRole('button', { name: 'Retrying…' })).toBeDisabled()
  })

  it('renders the topic tree when topics are loaded', () => {
    renderColumn(buildTopicTree())
    expect(screen.getByTestId('topic-tree')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('passes showCode through to the tree', () => {
    renderColumn(buildTopicTree(), { showCode: false })
    expect(screen.getByTestId('topic-tree')).toHaveAttribute('data-show-code', 'false')
  })

  it('renders nothing when there are no topics and no failure', () => {
    const { container } = renderColumn(buildTopicTree({ topics: [] }))
    expect(container).toBeEmptyDOMElement()
  })
})
