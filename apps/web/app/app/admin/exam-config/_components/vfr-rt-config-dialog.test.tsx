import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VfrRtPools } from '@/lib/queries/vfr-rt-pools'
import type { SubjectWithConfig } from '../types'
import type { VfrRtConfigView } from '../vfr-rt-queries'

// ---- Mocks -----------------------------------------------------------------

vi.mock('../actions/save-vfr-rt-exam-config', () => ({ saveVfrRtExamConfig: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { toast } from 'sonner'
import { saveVfrRtExamConfig } from '../actions/save-vfr-rt-exam-config'
import { VfrRtConfigDialog } from './vfr-rt-config-dialog'

// ---- Fixtures --------------------------------------------------------------

const S12 = 'All question pools are full.'
const S14 = 'Exam mode cannot be turned on. Fix the question pools below first.'
const S16 = 'Failed to check VFR RT question pools'
const S17 = 'The VFR RT part settings saved for this school are not valid.'
const S20 = 'There is no VFR RT exam to turn off. Turn on exam mode to save.'
const SHORT_P1 = 'Short: Part 1 (P1_ACRONYMS): 5 questions, 8 needed.'
const SHORT_P3 = 'Short: Part 3, P3_EMERGENCY Emergency: 1 questions, 2 needed.'
const S11 = 'Topic P2_DIALOG for Part 2 is missing.'
const SWITCH = 'Enable exam mode for this subject'

const noRow: SubjectWithConfig = {
  id: 'rt-1',
  code: 'RT',
  name: 'VFR Radiotelephony',
  short: 'RT',
  config: null,
  topics: [],
}

function withRow(enabled: boolean): SubjectWithConfig {
  return {
    ...noRow,
    config: {
      id: 'cfg-1',
      subjectId: 'rt-1',
      enabled,
      totalQuestions: 12,
      timeLimitSeconds: 3600,
      passMark: 60,
      distributions: [],
    },
  }
}

function fullPools(): VfrRtPools {
  return {
    total: 21,
    p1: { topicCode: 'P1_ACRONYMS', found: true, need: 8, have: 8 },
    p2: { topicCode: 'P2_DIALOG', found: true, need: 9, have: 9 },
    p3: {
      topicCode: 'P3_MC',
      found: true,
      subtopics: [
        { code: 'P3_NUMBERS', name: 'Numbers', need: 2, have: 2 },
        { code: 'P3_EMERGENCY', name: 'Emergency', need: 2, have: 2 },
      ],
    },
  }
}

const FULL: VfrRtConfigView = {
  subjectId: 'rt-1',
  partsValid: true,
  pools: fullPools(),
  shortfalls: [],
}

function shortP1(): VfrRtConfigView {
  const pools = fullPools()
  pools.p1.have = 5
  return { ...FULL, pools, shortfalls: [{ kind: 'short', text: SHORT_P1 }] }
}

function shortP3(): VfrRtConfigView {
  const pools = fullPools()
  ;(pools.p3.subtopics[1] as { have: number }).have = 1
  return { ...FULL, pools, shortfalls: [{ kind: 'short', text: SHORT_P3 }] }
}

function missingTopic(): VfrRtConfigView {
  const pools = fullPools()
  pools.p2 = { topicCode: 'P2_DIALOG', found: false, need: 9, have: 0 }
  return { ...FULL, pools, shortfalls: [{ kind: 'missing', text: S11 }] }
}

const INVALID: VfrRtConfigView = {
  subjectId: 'rt-1',
  partsValid: false,
  pools: null,
  shortfalls: [],
}

function open(subject: SubjectWithConfig, view: VfrRtConfigView | null) {
  const onOpenChange = vi.fn()
  render(
    <VfrRtConfigDialog subject={subject} view={view} open={true} onOpenChange={onOpenChange} />,
  )
  return onOpenChange
}

const save = () => screen.getByRole('button', { name: 'Save Config' })
const toggle = () => screen.getByRole('switch', { name: SWITCH })

beforeEach(() => {
  vi.resetAllMocks()
})

// ---- Tests -----------------------------------------------------------------

describe('VfrRtConfigDialog fixed settings', () => {
  it('shows the fixed settings and has no editable exam fields or distribution editor', () => {
    open(noRow, FULL)
    expect(screen.getByText('VFR Radiotelephony')).toBeInTheDocument()
    expect(screen.getByText('Time limit: 30 minutes')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Total Questions/i)).toBeNull()
    expect(screen.queryByLabelText(/Time Limit/i)).toBeNull()
    expect(screen.queryByLabelText(/Pass Mark/i)).toBeNull()
    expect(screen.queryByText(/distribution/i)).toBeNull()
  })

  it('describes the dialog for screen readers', () => {
    open(noRow, FULL)
    expect(
      screen.getByText('Turn exam mode on or off for VFR RT. The exam settings are fixed.'),
    ).toBeInTheDocument()
  })
})

describe('VfrRtConfigDialog rules per state', () => {
  it.each([
    ['full pools', FULL],
    ['short pools', shortP1()],
    ['a missing topic', missingTopic()],
    ['invalid part settings', INVALID],
    ['no view', null],
  ])(
    'row 1: lets an existing row be turned off with %s and saves enabled=false',
    async (_l, view) => {
      vi.mocked(saveVfrRtExamConfig).mockResolvedValue({ success: true })
      const onOpenChange = open(withRow(true), view)
      await userEvent.click(toggle())
      expect(save()).toBeEnabled()
      expect(screen.queryByText(S14)).toBeNull()
      expect(screen.queryByText(S20)).toBeNull()
      await userEvent.click(save())
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
      expect(saveVfrRtExamConfig).toHaveBeenCalledWith({ subjectId: 'rt-1', enabled: false })
      expect(toast.success).toHaveBeenCalledWith('Exam configuration saved')
    },
  )

  it('row 2: with no row and the switch off, disables Save and says why', () => {
    open(noRow, FULL)
    expect(toggle()).not.toBeChecked()
    expect(save()).toBeDisabled()
    expect(screen.getByText(S20)).toBeInTheDocument()
  })

  it('row 3: when pools could not be read, turning on disables Save and says why', async () => {
    open(noRow, null)
    await userEvent.click(toggle())
    expect(save()).toBeDisabled()
    expect(screen.getAllByText(S16).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(S20)).toBeNull()
  })

  it('row 4: when part settings are invalid, turning on disables Save and says why', async () => {
    open(withRow(false), INVALID)
    await userEvent.click(toggle())
    expect(save()).toBeDisabled()
    expect(screen.getAllByText(S17).length).toBeGreaterThanOrEqual(1)
  })

  it('row 5: when a topic is missing, turning on disables Save and names the topic', async () => {
    open(noRow, missingTopic())
    await userEvent.click(toggle())
    expect(save()).toBeDisabled()
    expect(screen.getByText(S14)).toBeInTheDocument()
    expect(screen.getByText(S11)).toBeInTheDocument()
  })

  it.each([
    ['Part 1', shortP1(), SHORT_P1],
    ['a Part 3 sub-topic', shortP3(), SHORT_P3],
  ])(
    'row 6: when %s is short, turning on disables Save and shows the short line',
    async (_l, view, line) => {
      open(withRow(false), view)
      await userEvent.click(toggle())
      expect(save()).toBeDisabled()
      expect(screen.getByText(S14)).toBeInTheDocument()
      expect(screen.getByText(line)).toBeInTheDocument()
      expect(screen.queryByText(S12)).toBeNull()
    },
  )

  it('row 7: with full pools and an existing row, turning on enables Save and saves enabled=true', async () => {
    vi.mocked(saveVfrRtExamConfig).mockResolvedValue({ success: true })
    const onOpenChange = open(withRow(false), FULL)
    await userEvent.click(toggle())
    expect(save()).toBeEnabled()
    expect(screen.getByText(S12)).toBeInTheDocument()
    expect(screen.queryByText(S14)).toBeNull()
    await userEvent.click(save())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(saveVfrRtExamConfig).toHaveBeenCalledWith({ subjectId: 'rt-1', enabled: true })
  })

  it('row 8: with full pools and no row, turning on enables Save and saves enabled=true', async () => {
    vi.mocked(saveVfrRtExamConfig).mockResolvedValue({ success: true })
    open(noRow, FULL)
    await userEvent.click(toggle())
    expect(save()).toBeEnabled()
    expect(screen.getByText(S12)).toBeInTheDocument()
    expect(screen.queryByText(S20)).toBeNull()
    await userEvent.click(save())
    await waitFor(() =>
      expect(saveVfrRtExamConfig).toHaveBeenCalledWith({ subjectId: 'rt-1', enabled: true }),
    )
  })
})

describe('VfrRtConfigDialog failure', () => {
  it('shows the action error inline as an alert and as a toast, and stays open', async () => {
    vi.mocked(saveVfrRtExamConfig).mockResolvedValue({
      success: false,
      error: 'Cannot turn on exam mode. Short: Part 1 (P1_ACRONYMS): 5 questions, 8 needed.',
    })
    const onOpenChange = open(noRow, FULL)
    await userEvent.click(toggle())
    await userEvent.click(save())
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'Cannot turn on exam mode. Short: Part 1 (P1_ACRONYMS): 5 questions, 8 needed.',
    )
    expect(toast.error).toHaveBeenCalledWith(
      'Cannot turn on exam mode. Short: Part 1 (P1_ACRONYMS): 5 questions, 8 needed.',
    )
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
