import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../actions/upsert-question', () => ({ upsertQuestion: vi.fn() }))
vi.mock('../actions/get-correct-option', () => ({ getCorrectOption: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const UUID = '00000000-0000-4000-a000-000000000001'

type FieldProps = {
  correctOptionId: string
  explanationText: string
  explanationImageUrl: string | null
  onSubjectChange: (v: string) => void
  onTopicChange: (v: string) => void
  onQuestionTextChange: (v: string) => void
  onOptionsChange: (v: { id: 'a' | 'b' | 'c' | 'd'; text: string }[]) => void
  onCorrectOptionChange: (v: 'a' | 'b' | 'c' | 'd') => void
  onExplanationTextChange: (v: string) => void
}

vi.mock('./question-form-fields', () => ({
  QuestionFormFields: (p: FieldProps) => (
    <div>
      <output data-testid="seeded">
        {`${p.correctOptionId}|${p.explanationText}|${p.explanationImageUrl ?? 'none'}`}
      </output>
      <button type="button" onClick={() => p.onSubjectChange(UUID)}>
        set-subject
      </button>
      <button type="button" onClick={() => p.onTopicChange(UUID)}>
        set-topic
      </button>
      <button type="button" onClick={() => p.onQuestionTextChange('What?')}>
        set-text
      </button>
      <button
        type="button"
        onClick={() =>
          p.onOptionsChange([
            { id: 'a', text: 'A1' },
            { id: 'b', text: 'B1' },
            { id: 'c', text: 'C1' },
            { id: 'd', text: 'D1' },
          ])
        }
      >
        set-options
      </button>
      <button type="button" onClick={() => p.onCorrectOptionChange('a')}>
        set-correct
      </button>
      <button type="button" onClick={() => p.onExplanationTextChange('Because.')}>
        set-explanation
      </button>
    </div>
  ),
}))

import type { SyllabusTree } from '../../syllabus/types'
import { getCorrectOption } from '../actions/get-correct-option'
import { upsertQuestion } from '../actions/upsert-question'
import type { QuestionRow } from '../types'
import { QuestionFormDialog } from './question-form-dialog'

const EDIT_QUESTION: QuestionRow = {
  id: UUID,
  question_number: null,
  question_text: 'What keeps a wing aloft?',
  difficulty: 'medium',
  status: 'active',
  subject_id: UUID,
  topic_id: UUID,
  subtopic_id: null,
  subject: null,
  topic: null,
  subtopic: null,
  options: [
    { id: 'a', text: 'A1' },
    { id: 'b', text: 'B1' },
    { id: 'c', text: 'C1' },
    { id: 'd', text: 'D1' },
  ],
  correct_option_id: null,
  question_image_url: null,
  lo_reference: null,
  has_calculations: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

async function openDialog(tree: SyllabusTree = []) {
  render(<QuestionFormDialog tree={tree} trigger={<button type="button">open</button>} />)
  await userEvent.click(screen.getByRole('button', { name: 'open' }))
}

const STEPS = [
  'set-subject',
  'set-topic',
  'set-text',
  'set-options',
  'set-correct',
  'set-explanation',
]

beforeEach(() => {
  vi.clearAllMocks()
})

describe('QuestionFormDialog — submit gating (#888)', () => {
  it('disables Create Question on an empty form', async () => {
    await openDialog()
    expect(screen.getByRole('button', { name: 'Create Question' })).toBeDisabled()
  })

  it.each(STEPS)('keeps Create Question disabled when only %s is missing', async (missing) => {
    await openDialog()
    for (const step of STEPS.filter((s) => s !== missing)) {
      await userEvent.click(screen.getByRole('button', { name: step }))
    }
    expect(screen.getByRole('button', { name: 'Create Question' })).toBeDisabled()
  })

  it('enables Create Question once every required field is set', async () => {
    await openDialog()
    for (const step of STEPS) {
      await userEvent.click(screen.getByRole('button', { name: step }))
    }
    expect(screen.getByRole('button', { name: 'Create Question' })).toBeEnabled()
  })

  it('keeps Create Question disabled when the chosen topic has subtopics and none is selected', async () => {
    const tree = [
      {
        id: UUID,
        topics: [{ id: UUID, subtopics: [{ id: 'st-1' }] }],
      },
    ] as unknown as SyllabusTree
    await openDialog(tree)
    for (const step of STEPS) {
      await userEvent.click(screen.getByRole('button', { name: step }))
    }
    expect(screen.getByRole('button', { name: 'Create Question' })).toBeDisabled()
  })
})

describe('QuestionFormDialog — explanation from the open-time call (#1397)', () => {
  function openEdit() {
    render(
      <QuestionFormDialog
        tree={[]}
        question={EDIT_QUESTION}
        trigger={<button type="button">open</button>}
      />,
    )
    return userEvent.click(screen.getByRole('button', { name: 'open' }))
  }

  it('seeds the explanation text and image from the single open-time call', async () => {
    vi.mocked(getCorrectOption).mockResolvedValue({
      correctOptionId: 'c',
      explanationText: 'Lift opposes weight.',
      explanationImageUrl: 'https://cdn.example.com/e.png',
    })

    await openEdit()

    expect(getCorrectOption).toHaveBeenCalledTimes(1)
    expect(getCorrectOption).toHaveBeenCalledWith(UUID)
    expect(await screen.findByTestId('seeded')).toHaveTextContent(
      'c|Lift opposes weight.|https://cdn.example.com/e.png',
    )
  })

  it('saves the seeded explanation unchanged', async () => {
    vi.mocked(getCorrectOption).mockResolvedValue({
      correctOptionId: 'c',
      explanationText: 'Lift opposes weight.',
      explanationImageUrl: 'https://cdn.example.com/e.png',
    })
    vi.mocked(upsertQuestion).mockResolvedValue({ success: true })

    await openEdit()
    await userEvent.click(await screen.findByRole('button', { name: 'Save Changes' }))

    expect(upsertQuestion).toHaveBeenCalledTimes(1)
    expect(upsertQuestion).toHaveBeenCalledWith(
      expect.objectContaining({
        id: UUID,
        correct_option_id: 'c',
        explanation_text: 'Lift opposes weight.',
        explanation_image_url: 'https://cdn.example.com/e.png',
      }),
    )
  })

  it('does not open when the open-time call loaded nothing', async () => {
    vi.mocked(getCorrectOption).mockResolvedValue({
      correctOptionId: null,
      explanationText: null,
      explanationImageUrl: null,
    })

    await openEdit()

    expect(getCorrectOption).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Save Changes' })).toBeNull()
  })
})
