'use client'

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubjectWithConfig } from '../types'
import type { VfrRtConfigView } from '../vfr-rt-queries'
import { ExamConfigPageShell } from './exam-config-page-shell'

// ---- Mocks -----------------------------------------------------------------

vi.mock('./subject-config-card', () => ({
  SubjectConfigCard: ({
    subject,
    onEdit,
    summary,
  }: {
    subject: SubjectWithConfig
    onEdit: () => void
    summary?: string
  }) => (
    <>
      <button type="button" onClick={onEdit} data-testid={`card-${subject.id}`}>
        {subject.name}
      </button>
      <span data-testid={`summary-${subject.id}`}>{summary ?? ''}</span>
    </>
  ),
}))

vi.mock('./vfr-rt-config-dialog', () => ({
  VfrRtConfigDialog: ({
    subject,
    view,
    open,
  }: {
    subject: SubjectWithConfig
    view: { pools: unknown } | null
    open: boolean
  }) =>
    open ? (
      <div
        data-testid="rt-dialog"
        data-subject-id={subject.id}
        data-view={view ? 'view' : 'none'}
      />
    ) : null,
}))

vi.mock('./config-form-dialog', () => ({
  ConfigFormDialog: ({
    subject,
    open,
    onOpenChange,
  }: {
    subject: SubjectWithConfig
    open: boolean
    onOpenChange: (open: boolean) => void
  }) =>
    open ? (
      <div data-testid="dialog" data-subject-id={subject.id}>
        <button type="button" onClick={() => onOpenChange(false)}>
          Close Dialog
        </button>
      </div>
    ) : null,
}))

// ---- Fixtures --------------------------------------------------------------

const SUBJECT_1: SubjectWithConfig = {
  id: 'subj-1',
  code: 'AGK',
  name: 'General Knowledge',
  short: 'GK',
  config: null,
  topics: [],
}

const SUBJECT_2: SubjectWithConfig = {
  id: 'subj-2',
  code: 'MET',
  name: 'Meteorology',
  short: 'MET',
  config: null,
  topics: [],
}

// ---- Tests -----------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

describe('ExamConfigPageShell', () => {
  describe('rendering', () => {
    it('renders a card for every subject', () => {
      render(<ExamConfigPageShell subjects={[SUBJECT_1, SUBJECT_2]} />)
      expect(screen.getByTestId('card-subj-1')).toBeTruthy()
      expect(screen.getByTestId('card-subj-2')).toBeTruthy()
    })

    it('does not render the dialog when no subject is being edited', () => {
      render(<ExamConfigPageShell subjects={[SUBJECT_1]} />)
      expect(screen.queryByTestId('dialog')).toBeNull()
    })
  })

  describe('editing a subject', () => {
    it('opens the dialog for the correct subject when a card edit is triggered', async () => {
      render(<ExamConfigPageShell subjects={[SUBJECT_1, SUBJECT_2]} />)

      await userEvent.click(screen.getByTestId('card-subj-2'))

      const dialog = screen.getByTestId('dialog')
      expect(dialog.getAttribute('data-subject-id')).toBe('subj-2')
    })

    it('closes the dialog when the close button is clicked', async () => {
      render(<ExamConfigPageShell subjects={[SUBJECT_1]} />)

      await userEvent.click(screen.getByTestId('card-subj-1'))
      expect(screen.getByTestId('dialog')).toBeTruthy()

      await userEvent.click(screen.getByRole('button', { name: 'Close Dialog' }))

      await waitFor(() => {
        expect(screen.queryByTestId('dialog')).toBeNull()
      })
    })

    it('switches the dialog to a different subject when another card edit is triggered', async () => {
      render(<ExamConfigPageShell subjects={[SUBJECT_1, SUBJECT_2]} />)

      await userEvent.click(screen.getByTestId('card-subj-1'))
      expect(screen.getByTestId('dialog').getAttribute('data-subject-id')).toBe('subj-1')

      // Close first, then open the second subject
      await userEvent.click(screen.getByRole('button', { name: 'Close Dialog' }))
      await userEvent.click(screen.getByTestId('card-subj-2'))

      expect(screen.getByTestId('dialog').getAttribute('data-subject-id')).toBe('subj-2')
    })
  })
})

// ---- VFR RT ----------------------------------------------------------------

const RT_NO_ROW: SubjectWithConfig = {
  id: 'subj-rt',
  code: 'RT',
  name: 'VFR Radiotelephony',
  short: 'RT',
  config: null,
  topics: [],
}

const RT_WITH_ROW: SubjectWithConfig = {
  ...RT_NO_ROW,
  config: {
    id: 'cfg-rt',
    subjectId: 'subj-rt',
    enabled: true,
    totalQuestions: 12,
    timeLimitSeconds: 3600,
    passMark: 60,
    distributions: [],
  },
}

function rtView(total: number): VfrRtConfigView {
  return {
    subjectId: 'subj-rt',
    partsValid: true,
    shortfalls: [],
    pools: {
      total,
      p1: { topicCode: 'P1_ACRONYMS', found: true, need: 8, have: 8 },
      p2: { topicCode: 'P2_DIALOG', found: true, need: 9, have: 9 },
      p3: { topicCode: 'P3_MC', found: true, subtopics: [] },
    },
  }
}

describe('ExamConfigPageShell VFR RT', () => {
  it.each([
    ['with a view', rtView(25)],
    ['when the view is null', null],
  ])('opens the VFR RT dialog, not the generic form, %s', async (_label, view) => {
    render(<ExamConfigPageShell subjects={[RT_NO_ROW, SUBJECT_1]} vfrRt={view} />)
    await userEvent.click(screen.getByTestId('card-subj-rt'))
    expect(screen.getByTestId('rt-dialog').getAttribute('data-subject-id')).toBe('subj-rt')
    expect(screen.getByTestId('rt-dialog').getAttribute('data-view')).toBe(view ? 'view' : 'none')
    expect(screen.queryByTestId('dialog')).toBeNull()
  })

  it('opens the VFR RT dialog when the vfrRt prop is omitted', async () => {
    render(<ExamConfigPageShell subjects={[RT_NO_ROW]} />)
    await userEvent.click(screen.getByTestId('card-subj-rt'))
    expect(screen.getByTestId('rt-dialog').getAttribute('data-view')).toBe('none')
  })

  it.each([25, 21])('summarises a configured RT subject with the live total %i', (total) => {
    render(<ExamConfigPageShell subjects={[RT_WITH_ROW]} vfrRt={rtView(total)} />)
    expect(screen.getByTestId('summary-subj-rt').textContent).toBe(
      `${total} Q · 30 min · 75 % each part`,
    )
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    [
      'invalid parts',
      { subjectId: 'subj-rt', partsValid: false, pools: null, shortfalls: [] } as VfrRtConfigView,
    ],
  ])('summarises a configured RT subject without a total when the view is %s', (_l, view) => {
    render(<ExamConfigPageShell subjects={[RT_WITH_ROW]} vfrRt={view} />)
    expect(screen.getByTestId('summary-subj-rt').textContent).toBe('30 min · 75 % each part')
  })
})
