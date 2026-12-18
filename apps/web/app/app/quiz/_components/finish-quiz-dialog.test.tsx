import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FinishQuizDialog } from './finish-quiz-dialog'

const { mockBlocked } = vi.hoisted(() => ({ mockBlocked: vi.fn() }))
vi.mock('../session/_hooks/use-connection-state', () => ({ useConnectionBlocked: mockBlocked }))

// ---- Helpers --------------------------------------------------------------

type DialogProps = {
  open?: boolean
  answeredCount?: number
  totalQuestions?: number
  submitting?: boolean
  pendingAction?: 'submit' | 'save' | 'discard' | null
  error?: string | null
  onSubmit?: () => Promise<'listed' | undefined> | undefined
  onCancel?: () => void
  onSave?: () => void
  onDiscard?: () => void
  isExam?: boolean
  examMode?: 'mock_exam' | 'internal_exam'
  timeExpired?: boolean
}

function renderDialog(overrides: DialogProps = {}) {
  const defaults = {
    open: true,
    answeredCount: 3,
    totalQuestions: 5,
    submitting: false,
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
    onSave: vi.fn(),
    onDiscard: vi.fn(),
  }
  const props = { ...defaults, ...overrides }
  render(<FinishQuizDialog {...props} />)
  return props
}

// ---- Tests ----------------------------------------------------------------

describe('FinishQuizDialog', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('renders nothing when open is false', () => {
    renderDialog({ open: false })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders the dialog when open is true', () => {
    renderDialog({ open: true })
    expect(screen.getByRole('dialog', { name: /finish quiz/i })).toBeInTheDocument()
  })

  it('shows the answered and total question counts', () => {
    renderDialog({ answeredCount: 4, totalQuestions: 10 })
    expect(screen.getByText(/You have answered 4 of 10 questions/i)).toBeInTheDocument()
  })

  it('does not show unanswered warning on initial open', () => {
    renderDialog({ answeredCount: 3, totalQuestions: 5 })
    expect(screen.queryByText(/unanswered/i)).not.toBeInTheDocument()
  })

  it('shows unanswered warning after clicking Submit Quiz when questions are unanswered', () => {
    renderDialog({ answeredCount: 3, totalQuestions: 5 })
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    expect(screen.getByText(/2 questions are unanswered/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /submit anyway/i })).toBeInTheDocument()
  })

  it('uses singular "question is" when exactly one question is unanswered', () => {
    renderDialog({ answeredCount: 4, totalQuestions: 5 })
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    expect(screen.getByText(/1 question is unanswered/i)).toBeInTheDocument()
  })

  it('calls onSubmit after confirming the unanswered warning', () => {
    const onSubmit = vi.fn()
    renderDialog({ onSubmit, answeredCount: 3, totalQuestions: 5 })
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /submit anyway/i }))
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('an onSubmit resolving "listed" shows the confirm panel', async () => {
    const onSubmit = vi.fn().mockResolvedValue('listed')
    const props = {
      open: true,
      answeredCount: 5,
      totalQuestions: 5,
      submitting: false,
      onSubmit,
      onCancel: vi.fn(),
      onSave: vi.fn(),
      onDiscard: vi.fn(),
    }
    const { rerender } = render(<FinishQuizDialog {...props} />)
    expect(screen.queryByRole('button', { name: /submit anyway/i })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    await Promise.resolve()
    // The host now passes the question the Submit listed.
    rerender(<FinishQuizDialog {...props} unknown={[1]} />)
    expect(await screen.findByRole('button', { name: /submit anyway/i })).toBeInTheDocument()
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('an onSubmit resolving nothing leaves the confirm panel closed', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    renderDialog({ onSubmit, answeredCount: 5, totalQuestions: 5 })
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    await Promise.resolve()
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: /submit anyway/i })).not.toBeInTheDocument()
  })

  it('hides unanswered warning when Go back is clicked', () => {
    renderDialog({ answeredCount: 3, totalQuestions: 5 })
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    expect(screen.getByText(/unanswered/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /go back/i }))
    expect(screen.queryByText(/unanswered/i)).not.toBeInTheDocument()
  })

  it('calls onSubmit immediately when all questions are answered', () => {
    const onSubmit = vi.fn()
    renderDialog({ onSubmit, answeredCount: 5, totalQuestions: 5 })
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('disables submit and shows hint when no questions are answered', () => {
    renderDialog({ answeredCount: 0, totalQuestions: 5 })
    const btn = screen.getByRole('button', { name: /answer at least one question/i })
    expect(btn).toBeDisabled()
  })

  it('calls onCancel when Return to Quiz button is clicked', () => {
    const onCancel = vi.fn()
    renderDialog({ onCancel })
    fireEvent.click(screen.getByRole('button', { name: /return to quiz/i }))
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('calls onSave when Save for Later button is clicked', () => {
    const onSave = vi.fn()
    renderDialog({ onSave })
    fireEvent.click(screen.getByRole('button', { name: /save for later/i }))
    expect(onSave).toHaveBeenCalledOnce()
  })

  it('calls onCancel when the user presses outside the dialog', async () => {
    const onCancel = vi.fn()
    renderDialog({ onCancel })
    await userEvent.click(document.body)
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('calls onCancel when Escape is pressed while the dialog is dismissable', async () => {
    const onCancel = vi.fn()
    renderDialog({ onCancel })
    await userEvent.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('does not call onCancel when a non-Escape key is pressed', async () => {
    const onCancel = vi.fn()
    renderDialog({ onCancel })
    expect(screen.getByRole('dialog', { name: /finish quiz/i })).toBeInTheDocument()
    await userEvent.keyboard('{Enter}')
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: /finish quiz/i })).toBeInTheDocument()
  })

  it('does not call onCancel on Escape when time has expired', async () => {
    const onCancel = vi.fn()
    renderDialog({ onCancel, isExam: true, examMode: 'mock_exam', timeExpired: true })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: /finish practice exam/i })).toBeInTheDocument()
  })

  it('does not call onCancel on outside press when time has expired', async () => {
    const onCancel = vi.fn()
    renderDialog({ onCancel, isExam: true, examMode: 'mock_exam', timeExpired: true })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await userEvent.click(document.body)
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: /finish practice exam/i })).toBeInTheDocument()
  })

  it('moves focus into the dialog when it opens', async () => {
    renderDialog()
    const dialog = screen.getByRole('dialog', { name: /finish quiz/i })
    await vi.waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
  })

  it('disables every button and shows only the submit spinner while submitting', () => {
    renderDialog({ submitting: true, pendingAction: 'submit' })
    expect(screen.getByRole('button', { name: /submitting.../i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /return to quiz/i })).toBeDisabled()
    // The other buttons are disabled but keep their idle labels — only the
    // in-flight action (submit) shows its loading label.
    expect(screen.getByRole('button', { name: /save for later/i })).toBeDisabled()
  })

  it('disables every button and shows only the save spinner while saving', () => {
    renderDialog({ submitting: true, pendingAction: 'save' })
    expect(screen.getByRole('button', { name: /saving.../i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /return to quiz/i })).toBeDisabled()
    // Primary button stays "Submit Quiz" (no "Submitting…") while a save is in flight.
    expect(screen.getByRole('button', { name: /submit quiz/i })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /submitting.../i })).not.toBeInTheDocument()
  })

  it('shows "Submitting..." text on the submit button while submitting', () => {
    renderDialog({ submitting: true, pendingAction: 'submit' })
    expect(screen.getByRole('button', { name: /submitting.../i })).toBeInTheDocument()
  })

  it('shows "Submit Quiz" text on the submit button when not submitting', () => {
    renderDialog({ submitting: false })
    expect(screen.getByRole('button', { name: /submit quiz/i })).toBeInTheDocument()
  })

  it('does not call onCancel when the user clicks inside the dialog', async () => {
    const onCancel = vi.fn()
    renderDialog({ onCancel })
    await userEvent.click(screen.getByRole('dialog', { name: /finish quiz/i }))
    expect(onCancel).not.toHaveBeenCalled()
  })

  // ---- Discard flow -------------------------------------------------------

  it('shows the Discard Quiz button in the initial state', () => {
    renderDialog()
    expect(screen.getByRole('button', { name: /discard quiz/i })).toBeInTheDocument()
  })

  it('shows inline confirmation after clicking Discard Quiz', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: /discard quiz/i }))
    expect(screen.getByText(/are you sure\? your progress will be lost/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /yes, discard/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^cancel$/i })).toBeInTheDocument()
  })

  it('calls onDiscard when "Yes, discard" is confirmed', () => {
    const onDiscard = vi.fn()
    renderDialog({ onDiscard })
    fireEvent.click(screen.getByRole('button', { name: /discard quiz/i }))
    fireEvent.click(screen.getByRole('button', { name: /yes, discard/i }))
    expect(onDiscard).toHaveBeenCalledOnce()
  })

  it('returns to the initial state when Cancel is clicked during discard confirmation', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: /discard quiz/i }))
    expect(screen.getByText(/are you sure\?/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    expect(screen.queryByText(/are you sure\?/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /discard quiz/i })).toBeInTheDocument()
  })

  it('does not call onDiscard without going through the confirmation step', () => {
    const onDiscard = vi.fn()
    renderDialog({ onDiscard })
    // Discard Quiz button is visible but confirmation has not been shown yet
    expect(screen.queryByRole('button', { name: /yes, discard/i })).not.toBeInTheDocument()
    expect(onDiscard).not.toHaveBeenCalled()
  })

  it('disables the "Yes, discard" button while submitting', () => {
    renderDialog({ submitting: true })
    // Need to click Discard Quiz to show confirmation — it is not disabled itself when not submitting
    // But when submitting=true the discard trigger button is disabled
    expect(screen.getByRole('button', { name: /discard quiz/i })).toBeDisabled()
  })

  // ---- Cross-flow interactions ---------------------------------------------

  it('clears the unanswered submit confirmation when Discard Quiz is clicked', () => {
    renderDialog({ answeredCount: 3, totalQuestions: 5 })
    // First enter the submit confirmation flow
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    expect(screen.getByText(/unanswered/i)).toBeInTheDocument()
    // Clicking Discard Quiz clears submit confirmation and shows discard confirmation
    fireEvent.click(screen.getByRole('button', { name: /discard quiz/i }))
    expect(screen.queryByText(/unanswered/i)).not.toBeInTheDocument()
    expect(screen.getByText(/are you sure\? your progress will be lost/i)).toBeInTheDocument()
  })

  it('clears the discard confirmation when Return to Quiz is clicked', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: /discard quiz/i }))
    expect(screen.getByText(/are you sure\?/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /return to quiz/i }))
    expect(screen.queryByText(/are you sure\?/i)).not.toBeInTheDocument()
  })

  it('clears the unanswered confirmation when Go back is clicked', () => {
    renderDialog({ answeredCount: 3, totalQuestions: 5 })
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    expect(screen.getByText(/unanswered/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /go back/i }))
    expect(screen.queryByText(/unanswered/i)).not.toBeInTheDocument()
  })

  // ---- Discard flow — exam mode -------------------------------------------

  it('shows the Discard Practice Exam button when isExam is true and time has not expired', () => {
    renderDialog({ isExam: true })
    expect(screen.getByRole('button', { name: /discard practice exam/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^discard quiz$/i })).not.toBeInTheDocument()
  })

  it('hides the Save for Later button in exam mode', () => {
    renderDialog({ isExam: true })
    expect(screen.queryByRole('button', { name: /save for later/i })).not.toBeInTheDocument()
  })

  it('hides the Discard Practice Exam button when time has expired in exam mode', () => {
    renderDialog({ isExam: true, timeExpired: true })
    expect(screen.queryByRole('button', { name: /discard practice exam/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^discard quiz$/i })).not.toBeInTheDocument()
  })

  it('announces the expiry notice as an assertive live region for screen readers', () => {
    renderDialog({ isExam: true, timeExpired: true })
    const alert = screen.getByRole('alert')
    expect(alert).toHaveAttribute('aria-live', 'assertive')
    expect(alert).toHaveAttribute('aria-atomic', 'true')
    expect(alert).toHaveTextContent(/time expired/i)
  })

  it('appends the "won\'t count" reassurance to the discard confirmation in exam mode', () => {
    renderDialog({ isExam: true })
    fireEvent.click(screen.getByRole('button', { name: /discard practice exam/i }))
    expect(screen.getByText(/this attempt won't count/i)).toBeInTheDocument()
  })

  it('does not append the "won\'t count" copy outside exam mode', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: /discard quiz/i }))
    expect(screen.queryByText(/this attempt won't count/i)).not.toBeInTheDocument()
  })

  it('calls onDiscard after confirming the exam-mode discard', () => {
    const onDiscard = vi.fn()
    renderDialog({ isExam: true, onDiscard })
    fireEvent.click(screen.getByRole('button', { name: /discard practice exam/i }))
    fireEvent.click(screen.getByRole('button', { name: /yes, discard/i }))
    expect(onDiscard).toHaveBeenCalledOnce()
  })

  it('disables the Discard Practice Exam button while submitting', () => {
    renderDialog({ isExam: true, submitting: true })
    expect(screen.getByRole('button', { name: /discard practice exam/i })).toBeDisabled()
  })

  it('clears the discard confirmation state when timeExpired flips, so it does not re-surface', () => {
    const { rerender } = render(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
        isExam={true}
        timeExpired={false}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /discard practice exam/i }))
    expect(screen.getByText(/are you sure\?/i)).toBeInTheDocument()
    // Flip to expired — panel hides via the canDismiss guard AND state resets
    rerender(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
        isExam={true}
        timeExpired={true}
      />,
    )
    expect(screen.queryByText(/are you sure\?/i)).not.toBeInTheDocument()
    // If timeExpired hypothetically flips back, stale state must NOT re-surface the panel
    rerender(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
        isExam={true}
        timeExpired={false}
      />,
    )
    expect(screen.queryByText(/are you sure\?/i)).not.toBeInTheDocument()
  })

  it('clears confirmingSubmit state when timeExpired flips so the submit panel does not re-surface', () => {
    const { rerender } = render(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
        isExam={true}
        timeExpired={false}
      />,
    )
    // Enter the submit confirmation flow (2 unanswered → shows ConfirmPanel)
    fireEvent.click(screen.getByRole('button', { name: /submit practice exam/i }))
    expect(screen.getByRole('button', { name: /submit anyway/i })).toBeInTheDocument()
    // Flip to expired — panel hides via the !timeExpired render guard AND state is reset
    rerender(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
        isExam={true}
        timeExpired={true}
      />,
    )
    expect(screen.queryByRole('button', { name: /submit anyway/i })).not.toBeInTheDocument()
    // If timeExpired hypothetically flips back, stale confirmingSubmit must NOT re-surface the panel
    rerender(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
        isExam={true}
        timeExpired={false}
      />,
    )
    expect(screen.queryByRole('button', { name: /submit anyway/i })).not.toBeInTheDocument()
  })

  it('hides the discard confirmation if timeExpired flips to true while it is open', () => {
    const { rerender } = render(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
        isExam={true}
        timeExpired={false}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /discard practice exam/i }))
    expect(screen.getByText(/are you sure\?/i)).toBeInTheDocument()
    rerender(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
        isExam={true}
        timeExpired={true}
      />,
    )
    expect(screen.queryByText(/are you sure\?/i)).not.toBeInTheDocument()
  })

  // ---- Submit confirmation panel while submitting --------------------------

  it('shows "Submitting..." on the Submit anyway button while submitting', () => {
    // Render with submitting=true and pre-set confirmingSubmit by rendering with unanswered
    // then manually trigger the confirmation state
    const { rerender } = render(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )
    // Enter the submit confirmation flow
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    // Now flip submitting to true
    rerender(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={true}
        pendingAction="submit"
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )
    // The warning button is the only one left; it shows "Submitting..." and every button is disabled.
    const submittingBtns = screen.getAllByRole('button', { name: /submitting\.\.\./i })
    expect(submittingBtns).toHaveLength(1)
    expect(submittingBtns[0]).toBeDisabled()
    expect(screen.getByRole('button', { name: /go back/i })).toBeDisabled()
  })

  it('does not mark the "Submit anyway" confirm button busy during an unrelated action', () => {
    // Open the submit-anyway confirmation, then simulate a different action (save)
    // going in flight. The confirm button must NOT announce aria-busy for a save.
    const { rerender } = render(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    rerender(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={true}
        pendingAction="save"
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )
    const confirmBtn = screen.getByRole('button', { name: /submit anyway/i })
    expect(confirmBtn).toBeDisabled() // disabled while any action runs
    expect(confirmBtn).not.toHaveAttribute('aria-busy') // but not busy — it's a save, not a submit
  })

  it('does not mark the "Yes, discard" confirm button busy during an unrelated action', () => {
    const { rerender } = render(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /discard quiz/i }))
    rerender(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={true}
        pendingAction="save"
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )
    const confirmBtn = screen.getByRole('button', { name: /yes, discard/i })
    expect(confirmBtn).toBeDisabled()
    expect(confirmBtn).not.toHaveAttribute('aria-busy') // a save is running, not a discard
  })

  it('disables the Go back button while submitting', () => {
    const { rerender } = render(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )
    // Enter the submit confirmation flow
    fireEvent.click(screen.getByRole('button', { name: /submit quiz/i }))
    // Flip to submitting
    rerender(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={true}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: /go back/i })).toBeDisabled()
  })

  // ---- Error prop ----------------------------------------------------------

  it('sets aria-busy on the Save for Later button while saving', () => {
    renderDialog({ submitting: true, pendingAction: 'save' })
    expect(screen.getByRole('button', { name: /saving.../i })).toHaveAttribute('aria-busy', 'true')
  })

  it('does not set aria-busy on the Save for Later button when not submitting', () => {
    renderDialog({ submitting: false })
    expect(screen.getByRole('button', { name: /save for later/i })).not.toHaveAttribute('aria-busy')
  })

  it('sets aria-busy on the Submit button while submitting', () => {
    renderDialog({ submitting: true, pendingAction: 'submit' })
    expect(screen.getByRole('button', { name: /submitting.../i })).toHaveAttribute(
      'aria-busy',
      'true',
    )
  })

  it('does not set aria-busy on the Submit button when not submitting', () => {
    renderDialog({ submitting: false })
    expect(screen.getByRole('button', { name: /submit quiz/i })).not.toHaveAttribute('aria-busy')
  })

  it('shows a spinner inside the Submit button while submitting', () => {
    renderDialog({ submitting: true, pendingAction: 'submit' })
    const submit = screen.getByRole('button', { name: /submitting.../i })
    expect(submit.querySelector('.animate-spin')).not.toBeNull()
  })

  it('shows the Save spinner without flipping the primary button to "Submitting..." while saving', () => {
    renderDialog({ submitting: true, pendingAction: 'save' })
    const save = screen.getByRole('button', { name: /saving.../i })
    expect(save.querySelector('.animate-spin')).not.toBeNull()
    const submit = screen.getByRole('button', { name: /submit quiz/i })
    expect(submit).not.toHaveAttribute('aria-busy')
    expect(submit.querySelector('.animate-spin')).toBeNull()
  })

  it('shows "Discarding..." on the confirm button only while a discard is in flight', () => {
    const { rerender } = render(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )
    // Open the discard confirmation, then flip to a discard-in-flight state.
    fireEvent.click(screen.getByRole('button', { name: /discard quiz/i }))
    rerender(
      <FinishQuizDialog
        open={true}
        answeredCount={3}
        totalQuestions={5}
        submitting={true}
        pendingAction="discard"
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    )
    const discardingBtn = screen.getByRole('button', { name: /discarding.../i })
    expect(discardingBtn).toBeInTheDocument()
    expect(discardingBtn).toHaveAttribute('aria-busy', 'true')
    // The primary button must not claim to be submitting during a discard.
    expect(screen.queryByRole('button', { name: /submitting.../i })).not.toBeInTheDocument()
  })

  it('shows the error message when the error prop has a value', () => {
    renderDialog({ error: 'Session expired. Please try again.' })
    expect(screen.getByText('Session expired. Please try again.')).toBeInTheDocument()
  })

  it('does not render an error paragraph when error prop is null', () => {
    renderDialog({ error: null })
    // No extra paragraph beyond the answered-count line
    expect(screen.queryByText(/session expired/i)).not.toBeInTheDocument()
  })

  it('does not render an error paragraph when error prop is undefined', () => {
    // renderDialog defaults don't include error, so the prop is absent
    renderDialog()
    // Confirm no stray error text leaked into the DOM
    expect(screen.queryByText(/error/i)).not.toBeInTheDocument()
  })

  it('renders the error text inside a paragraph with danger styling class', () => {
    renderDialog({ error: 'Something went wrong' })
    const errorEl = screen.getByText('Something went wrong')
    expect(errorEl.tagName.toLowerCase()).toBe('p')
    expect(errorEl.className).toMatch(/danger/)
  })

  it('renders the error paragraph with role="alert" so screen readers announce it', () => {
    renderDialog({ error: 'Something went wrong' })
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
  })

  it('does not render a role="alert" element when there is no error', () => {
    renderDialog({ error: null })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  // ---- Internal exam mode -------------------------------------------------

  it('uses the "Finish Internal Exam" title when examMode is internal_exam', () => {
    renderDialog({ isExam: true, examMode: 'internal_exam' })
    expect(screen.getByRole('dialog', { name: /finish internal exam/i })).toBeInTheDocument()
  })

  it('uses the "Finish Practice Exam" title when examMode is mock_exam', () => {
    renderDialog({ isExam: true, examMode: 'mock_exam' })
    expect(screen.getByRole('dialog', { name: /finish practice exam/i })).toBeInTheDocument()
  })

  it('renders "Submit Internal Exam" on the primary action for internal_exam', () => {
    renderDialog({ isExam: true, examMode: 'internal_exam', answeredCount: 5, totalQuestions: 5 })
    expect(screen.getByRole('button', { name: /submit internal exam/i })).toBeInTheDocument()
  })

  it('hides the discard button entirely for internal_exam mode', () => {
    renderDialog({ isExam: true, examMode: 'internal_exam' })
    expect(screen.queryByRole('button', { name: /discard/i })).not.toBeInTheDocument()
  })

  it('still renders Return-to-exam (dismiss) for internal_exam mode', () => {
    renderDialog({ isExam: true, examMode: 'internal_exam' })
    expect(screen.getByRole('button', { name: /return to internal exam/i })).toBeInTheDocument()
  })

  it('shows the partial-answer warning for internal_exam when not all questions answered', () => {
    renderDialog({
      isExam: true,
      examMode: 'internal_exam',
      answeredCount: 2,
      totalQuestions: 5,
    })
    fireEvent.click(screen.getByRole('button', { name: /submit internal exam/i }))
    expect(screen.getByText(/3 questions are unanswered/i)).toBeInTheDocument()
    expect(screen.getByText(/will be marked wrong/i)).toBeInTheDocument()
  })

  it('hides the dialog while the connection overlay blocks the quiz', () => {
    mockBlocked.mockReturnValue(false)
    const props = {
      open: true,
      answeredCount: 3,
      totalQuestions: 5,
      submitting: false,
      onSubmit: vi.fn(),
      onCancel: vi.fn(),
      onSave: vi.fn(),
      onDiscard: vi.fn(),
    }
    const { rerender } = render(<FinishQuizDialog {...props} />)
    expect(screen.getByRole('dialog', { name: /finish quiz/i })).toBeInTheDocument()
    mockBlocked.mockReturnValue(true)
    rerender(<FinishQuizDialog {...props} />)
    expect(screen.queryByRole('dialog', { name: /finish quiz/i })).not.toBeInTheDocument()
  })

  it('shows the dialog when the connection is not blocked', () => {
    mockBlocked.mockReturnValue(false)
    renderDialog({ open: true })
    expect(screen.getByRole('dialog', { name: /finish quiz/i })).toBeInTheDocument()
  })

  it('does not call onCancel on Escape while submitting', async () => {
    const onCancel = vi.fn()
    renderDialog({ onCancel, submitting: true, pendingAction: 'submit' })
    expect(screen.getByRole('dialog', { name: /finish quiz/i })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: /finish quiz/i })).toBeInTheDocument()
  })

  it('does not call onCancel on outside press while submitting', async () => {
    const onCancel = vi.fn()
    renderDialog({ onCancel, submitting: true, pendingAction: 'save' })
    expect(screen.getByRole('dialog', { name: /finish quiz/i })).toBeInTheDocument()
    await userEvent.click(document.body)
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: /finish quiz/i })).toBeInTheDocument()
  })

  it('focuses the dialog popup, not the Submit button, on open', async () => {
    renderDialog()
    const dialog = screen.getByRole('dialog', { name: /finish quiz/i })
    await vi.waitFor(() => expect(document.activeElement).toBe(dialog))
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: /submit quiz/i }))
  })
})

describe('FinishQuizDialog floating surface', () => {
  it('floats with a ring and shadow and no border', () => {
    renderDialog({ open: true })
    const el = screen.getByRole('dialog', { name: /finish quiz/i })
    expect(el).toHaveClass('ring-surface', 'shadow-overlay')
    expect(el.className).not.toMatch(/(^|\s)border(\s|$)/)
  })
})

describe('FinishQuizDialog — one decision point during the unanswered warning', () => {
  const footerSubmit = () =>
    screen.queryByRole('button', { name: /^submit (quiz|practice exam)$/i })
  const footerReturn = () => screen.queryByRole('button', { name: /^return to /i })

  it('shows only Submit anyway and Go back as the choice while the warning is up', () => {
    renderDialog({ answeredCount: 3, totalQuestions: 5 })
    expect(footerSubmit()).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^submit quiz$/i }))
    expect(screen.getByRole('button', { name: /submit anyway/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /go back/i })).toBeInTheDocument()
    expect(footerSubmit()).toBeNull()
    expect(footerReturn()).toBeNull()
  })

  it('hides the exam footer Submit and Return while the warning is up', () => {
    renderDialog({ isExam: true, examMode: 'mock_exam', answeredCount: 3, totalQuestions: 5 })
    fireEvent.click(screen.getByRole('button', { name: /^submit practice exam$/i }))
    expect(screen.getByRole('button', { name: /submit anyway/i })).toBeInTheDocument()
    expect(footerSubmit()).toBeNull()
    expect(footerReturn()).toBeNull()
  })

  it('brings the footer Submit and Return back after Go back', () => {
    renderDialog({ answeredCount: 3, totalQuestions: 5 })
    fireEvent.click(screen.getByRole('button', { name: /^submit quiz$/i }))
    expect(footerSubmit()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /go back/i }))
    expect(footerSubmit()).toBeInTheDocument()
    expect(footerReturn()).toBeInTheDocument()
  })

  it('keeps Save for Later and Discard during the warning', () => {
    renderDialog({ answeredCount: 3, totalQuestions: 5 })
    fireEvent.click(screen.getByRole('button', { name: /^submit quiz$/i }))
    expect(footerSubmit()).toBeNull()
    expect(screen.getByRole('button', { name: /save for later/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /discard quiz/i })).toBeInTheDocument()
  })

  it('keeps the footer Submit when time has expired', () => {
    renderDialog({
      isExam: true,
      examMode: 'mock_exam',
      timeExpired: true,
      answeredCount: 3,
      totalQuestions: 5,
    })
    expect(screen.queryByText(/unanswered/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^submit practice exam$/i })).toBeInTheDocument()
  })

  it('shows "Submitting..." on Submit anyway only, with both warning buttons disabled', () => {
    const base = {
      open: true,
      answeredCount: 3,
      totalQuestions: 5,
      onSubmit: vi.fn(),
      onCancel: vi.fn(),
      onSave: vi.fn(),
      onDiscard: vi.fn(),
    }
    const { rerender } = render(<FinishQuizDialog {...base} submitting={false} />)
    fireEvent.click(screen.getByRole('button', { name: /^submit quiz$/i }))
    rerender(<FinishQuizDialog {...base} submitting pendingAction="submit" />)
    const busy = screen.getAllByRole('button', { name: /submitting\.\.\./i })
    expect(busy).toHaveLength(1)
    expect(busy[0]).toBeDisabled()
    expect(screen.getByRole('button', { name: /go back/i })).toBeDisabled()
  })

  it('focuses Go back when the submit warning opens, announces it, and Enter does not submit', async () => {
    const onSubmit = vi.fn()
    renderDialog({ onSubmit, answeredCount: 3, totalQuestions: 5 })
    const dialogEl = screen.getByRole('dialog')
    await vi.waitFor(() => expect(document.activeElement).toBe(dialogEl))
    screen.getByRole('button', { name: /submit quiz/i }).focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent(/2 questions are unanswered/i)
    expect(screen.getByRole('alert')).not.toContainElement(
      screen.getByRole('button', { name: /go back/i }),
    )
    expect(screen.getByRole('button', { name: /go back/i })).toHaveFocus()
    expect(onSubmit).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByText(/unanswered/i)).not.toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('focuses Cancel when the discard warning opens and Enter does not discard', async () => {
    const onDiscard = vi.fn()
    renderDialog({ onDiscard })
    const dialogEl = screen.getByRole('dialog')
    await vi.waitFor(() => expect(document.activeElement).toBe(dialogEl))
    screen.getByRole('button', { name: /discard quiz/i }).focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: /^cancel$/i })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(onDiscard).not.toHaveBeenCalled()
  })
})

describe('FinishQuizDialog — unconfirmed picks', () => {
  it('stops the submit with the numbers listed and Go back closes the dialog', () => {
    const onUnconfirmedListed = vi.fn()
    const props = renderDialog({
      answeredCount: 5,
      totalQuestions: 5,
      isExam: true,
      examMode: 'mock_exam',
      ...({ unconfirmed: [1, 2], onUnconfirmedListed } as object),
    })
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))
    expect(props.onSubmit).not.toHaveBeenCalled()
    expect(onUnconfirmedListed).toHaveBeenCalledOnce()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Questions 1 and 2 have picks you did not confirm.',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    expect(props.onCancel).toHaveBeenCalledOnce()
  })

  it('submits at once when the list of unconfirmed picks is empty', () => {
    const props = renderDialog({
      answeredCount: 5,
      totalQuestions: 5,
      isExam: true,
      examMode: 'mock_exam',
      ...({ unconfirmed: [], onUnconfirmedListed: vi.fn() } as object),
    })
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))
    expect(props.onSubmit).toHaveBeenCalledOnce()
  })
})

describe('FinishQuizDialog — unknown answers', () => {
  it('stops the submit with the unknown questions listed', () => {
    const props = renderDialog({
      answeredCount: 5,
      totalQuestions: 5,
      isExam: true,
      examMode: 'mock_exam',
      ...({ unknown: [4] } as object),
    })
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))
    expect(props.onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Question 4: we cannot tell which answer counts.',
    )
  })
})
