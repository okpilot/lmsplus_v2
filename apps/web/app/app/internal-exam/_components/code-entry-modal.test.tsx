import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRouterPush, mockStartInternalExam, mockGetActivePracticeSession, mockSaveBlocking } =
  vi.hoisted(() => ({
    mockRouterPush: vi.fn(),
    mockStartInternalExam: vi.fn(),
    mockGetActivePracticeSession: vi.fn(),
    mockSaveBlocking: vi.fn(),
  }))

vi.mock('@/app/app/quiz/actions/get-active-practice-session', () => ({
  getActivePracticeSession: (...args: unknown[]) => mockGetActivePracticeSession(...args),
}))
vi.mock('@/app/app/quiz/actions/save-blocking-quiz', () => ({
  saveBlockingQuizForLater: (...args: unknown[]) => mockSaveBlocking(...args),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockRouterPush }),
}))

vi.mock('../actions/start-internal-exam', () => ({
  startInternalExam: (...args: unknown[]) => mockStartInternalExam(...args),
}))

// Render Base UI Dialog as a plain div so jsdom can drive it deterministically.
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({
    open,
    onOpenChange,
    children,
  }: {
    open: boolean
    onOpenChange: (next: boolean) => void
    children: React.ReactNode
  }) =>
    open ? (
      <div data-testid="dialog">
        <button type="button" data-testid="dialog-dismiss" onClick={() => onOpenChange(false)} />
        {children}
      </div>
    ) : null,
  DialogContent: ({
    children,
    initialFocus,
  }: {
    children: React.ReactNode
    initialFocus?: () => unknown
  }) => <div ref={() => void initialFocus?.()}>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

import type { AvailableInternalExam } from '../queries'
import { CodeEntryModal, focusCodeInput } from './code-entry-modal'

const LEGACY_ROW: AvailableInternalExam = {
  id: 'code-legacy',
  subjectId: 'subj-1',
  subjectName: 'Air Law',
  subjectShort: 'ALW',
  expiresAt: '2026-11-29T23:00:00.000Z',
  issuedAt: '2026-11-29T09:00:00.000Z',
  admitted: true,
  briefing: null,
  sitting: null,
}

function sittingRow(
  mode: 'remote' | 'in_person' = 'remote',
  over: Partial<AvailableInternalExam> = {},
): AvailableInternalExam {
  return {
    ...LEGACY_ROW,
    id: `code-${mode}`,
    briefing: { totalQuestions: 20, timeLimitSeconds: 3600, passMark: 75 },
    sitting: {
      id: 'sit-1',
      scheduledAt: '2026-11-29T09:00:00.000Z',
      mode,
      status: 'open',
      permittedMaterials: 'Calculator',
    },
    ...over,
  }
}

function renderModal(row: AvailableInternalExam = LEGACY_ROW, open = true) {
  const onOpenChange = vi.fn()
  const utils = render(<CodeEntryModal open={open} onOpenChange={onOpenChange} row={row} />)
  return { ...utils, onOpenChange }
}

const startButton = () => screen.getByRole('button', { name: /start exam/i })
const checkbox = () =>
  screen.getByRole('checkbox', { name: /I have read and accept these conditions\./i })

async function typeCode(code = 'ABCD2345') {
  await userEvent.type(screen.getByTestId('code-input'), code)
}

describe('CodeEntryModal', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    Element.prototype.scrollIntoView = vi.fn()
    mockSaveBlocking.mockResolvedValue({ success: true })
  })

  it('disables the submit button when the input is empty', () => {
    renderModal()
    expect(screen.getByRole('button', { name: /start exam/i })).toBeDisabled()
  })

  it('uppercases input and rejects characters outside the Crockford alphabet', async () => {
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    // I, O, 0, 1 are NOT in the alphabet; lowercase should uppercase
    await userEvent.type(input, 'aiob01x9')
    // After sanitize: A (a→A), I rejected, O rejected, B (uppercased), 0 rejected, 1 rejected, X, 9
    expect(input.value).toBe('ABX9')
  })

  it('truncates input to 8 valid characters when more are pasted', async () => {
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    // 12 valid alphabet chars — sanitize() must clip to first 8.
    await userEvent.click(input)
    await userEvent.paste('ABCD2345EFGH')
    expect(input.value).toBe('ABCD2345')
    expect(input.value.length).toBe(8)
  })

  it('does NOT call the action when the code is shorter than 8 chars', async () => {
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    await userEvent.type(input, 'ABCD23')
    // submit button is disabled below 8 valid chars
    expect(screen.getByRole('button', { name: /start exam/i })).toBeDisabled()
    // also if user submits the form somehow, action shouldn't fire
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))
    expect(mockStartInternalExam).not.toHaveBeenCalled()
  })

  it('calls startInternalExam with a valid 8-char code', async () => {
    mockStartInternalExam.mockResolvedValue({ success: true, sessionId: 'sess-123' })
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    await userEvent.type(input, 'ABCD2345')
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))

    await waitFor(() => expect(mockStartInternalExam).toHaveBeenCalledWith({ code: 'ABCD2345' }))
  })

  it('navigates to /app/quiz/session/<id> on success without writing sessionStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    mockStartInternalExam.mockResolvedValue({ success: true, sessionId: 'sess-abc' })
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    await userEvent.type(input, 'ABCD2345')
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))

    await waitFor(() => expect(mockRouterPush).toHaveBeenCalledWith('/app/quiz/session/sess-abc'))
    expect(setItem).not.toHaveBeenCalled()
  })

  it('offers to save the open practice quiz when the start is blocked, then starts', async () => {
    mockStartInternalExam
      .mockResolvedValueOnce({ success: false, error: 'Another session is active', blocked: true })
      .mockResolvedValueOnce({ success: true, sessionId: 'sess-abc' })
    mockGetActivePracticeSession.mockResolvedValue({
      success: true,
      session: { sessionId: 'blocker-1', subjectName: 'Meteorology' },
    })
    renderModal()
    const input = screen.getByTestId('code-input')
    await userEvent.type(input, 'ABCD2345')
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))

    const offer = await screen.findByRole('button', {
      name: /save quiz for later and start exam/i,
    })
    await waitFor(() => expect(input).toBeEnabled())
    await userEvent.click(offer)

    await waitFor(() => expect(mockRouterPush).toHaveBeenCalledWith('/app/quiz/session/sess-abc'))
    expect(mockStartInternalExam).toHaveBeenCalledTimes(2)
    expect(mockSaveBlocking).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'blocker-1' }),
    )
  })

  it('withdraws the save-and-start offer when the code is edited, and starts only the new code', async () => {
    mockStartInternalExam
      .mockResolvedValueOnce({ success: false, error: 'Another session is active', blocked: true })
      .mockResolvedValueOnce({ success: true, sessionId: 'sess-new' })
    mockGetActivePracticeSession.mockResolvedValue({
      success: true,
      session: { sessionId: 'blocker-1', subjectName: 'Meteorology' },
    })
    renderModal()
    const input = screen.getByTestId('code-input')
    await userEvent.type(input, 'ABCD2345')
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))
    await screen.findByRole('button', { name: /save quiz for later and start exam/i })
    await waitFor(() => expect(input).toBeEnabled())

    await userEvent.type(input, '{Backspace}9')

    expect(
      screen.queryByRole('button', { name: /save quiz for later and start exam/i }),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Another session is active')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))
    await waitFor(() => expect(mockRouterPush).toHaveBeenCalledWith('/app/quiz/session/sess-new'))
    expect(mockStartInternalExam).toHaveBeenLastCalledWith({ code: 'ABCD2349' })
    expect(mockSaveBlocking).not.toHaveBeenCalled()
  })

  it('locks the code input while the open practice quiz is being saved', async () => {
    mockStartInternalExam.mockResolvedValueOnce({
      success: false,
      error: 'Another session is active',
      blocked: true,
    })
    mockGetActivePracticeSession.mockResolvedValue({
      success: true,
      session: { sessionId: 'blocker-1', subjectName: 'Meteorology' },
    })
    mockSaveBlocking.mockReturnValue(new Promise(() => {}))
    renderModal()
    const input = screen.getByTestId('code-input')
    await userEvent.type(input, 'ABCD2345')
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))

    const offer = await screen.findByRole('button', {
      name: /save quiz for later and start exam/i,
    })
    await waitFor(() => expect(input).toBeEnabled())
    await userEvent.click(offer)

    await waitFor(() => expect(input).toBeDisabled())
  })

  it('renders the action error with role="alert" and does not navigate on failure', async () => {
    mockStartInternalExam.mockResolvedValue({ success: false, error: 'This code has expired.' })
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    await userEvent.type(input, 'ABCD2345')
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/this code has expired/i),
    )
    expect(mockRouterPush).not.toHaveBeenCalled()
  })

  it('scrolls the error alert into view', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    mockStartInternalExam.mockResolvedValue({ success: false, error: 'This code has expired.' })
    renderModal()
    await userEvent.type(screen.getByTestId('code-input'), 'ABCD2345')
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))

    const alert = await screen.findByRole('alert')
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' }))
    expect(scrollIntoView.mock.contexts[0]).toBe(
      screen.getByTestId('code-input').nextElementSibling,
    )
    expect(scrollIntoView.mock.contexts[0]).toContainElement(alert)
  })

  it('scrolls the save-and-start offer into view when it appears', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    let resolveSession: (v: unknown) => void = () => {}
    mockStartInternalExam.mockResolvedValue({
      success: false,
      error: 'Another session is active',
      blocked: true,
    })
    mockGetActivePracticeSession.mockReturnValue(
      new Promise((resolve) => {
        resolveSession = resolve
      }),
    )
    renderModal()
    await userEvent.type(screen.getByTestId('code-input'), 'ABCD2345')
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))
    await waitFor(() => expect(mockGetActivePracticeSession).toHaveBeenCalled())
    expect(scrollIntoView).not.toHaveBeenCalled()

    resolveSession({
      success: true,
      session: { sessionId: 'blocker-1', subjectName: 'Meteorology' },
    })
    const offer = await screen.findByRole('button', { name: /save quiz for later and start exam/i })

    await waitFor(() => {
      const contexts: unknown[] = scrollIntoView.mock.contexts
      expect(contexts.some((el) => el instanceof Element && el.contains(offer))).toBe(true)
    })
  })

  it('does not scroll when there is no error and no offer', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    renderModal()
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('shows a generic error and does not navigate when the action throws', async () => {
    mockStartInternalExam.mockRejectedValue(new Error('boom'))
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    await userEvent.type(input, 'ABCD2345')
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/something went wrong/i),
    )
    expect(mockRouterPush).not.toHaveBeenCalled()
  })

  // ---- Synchronous re-entry guard -----------------------------------------

  it('starts the exam once when the form is submitted twice before the action resolves', async () => {
    // Never-resolving promise keeps isPending true so the button stays in the
    // loading state, simulating a double-submit race.
    let release: (v: { success: false; error: string }) => void = () => {}
    mockStartInternalExam.mockReturnValue(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    await userEvent.type(input, 'ABCD2345')

    const form = screen.getByTestId('code-entry-form')
    // Dispatch two submit events back-to-back without awaiting the transition.
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))

    await waitFor(() => expect(mockStartInternalExam).toHaveBeenCalledTimes(1))
    release({ success: false, error: 'done' })
    await screen.findByRole('alert')
  })

  it('allows a retry after the action returns a failure response', async () => {
    // First call fails, second call also fails — both must go through.
    mockStartInternalExam
      .mockResolvedValueOnce({ success: false, error: 'Code expired.' })
      .mockResolvedValueOnce({ success: false, error: 'Code expired again.' })
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    await userEvent.type(input, 'ABCD2345')

    const form = screen.getByTestId('code-entry-form')

    // First attempt — action returns a failure. Dispatch form submit and wait for
    // the error alert to appear (confirming the action ran and setError was called).
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/code expired/i))
    expect(mockStartInternalExam).toHaveBeenCalledTimes(1)

    // Lock resets on failure — second attempt dispatched after the alert confirms
    // the transition settled must also invoke the action.
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    await waitFor(() => expect(mockStartInternalExam).toHaveBeenCalledTimes(2))
  })

  it('allows a retry after the action throws', async () => {
    mockStartInternalExam
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({ success: false, error: 'Code expired.' })
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    await userEvent.type(input, 'ABCD2345')

    const form = screen.getByTestId('code-entry-form')

    // First attempt — action throws. Wait for the error alert (transition settled).
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/something went wrong/i),
    )
    expect(mockStartInternalExam).toHaveBeenCalledTimes(1)

    // Lock resets after a throw — second attempt must proceed.
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    await waitFor(() => expect(mockStartInternalExam).toHaveBeenCalledTimes(2))
  })

  it('cannot be cancelled or dismissed while the open practice quiz is being saved', async () => {
    mockStartInternalExam.mockResolvedValueOnce({
      success: false,
      error: 'Another session is active',
      blocked: true,
    })
    mockGetActivePracticeSession.mockResolvedValue({
      success: true,
      session: { sessionId: 'blocker-1', subjectName: 'Meteorology' },
    })
    mockSaveBlocking.mockReturnValue(new Promise(() => {}))
    const { onOpenChange } = renderModal()
    const input = screen.getByTestId('code-input')
    await userEvent.type(input, 'ABCD2345')
    await userEvent.click(screen.getByRole('button', { name: /start exam/i }))
    const offer = await screen.findByRole('button', {
      name: /save quiz for later and start exam/i,
    })
    await waitFor(() => expect(input).toBeEnabled())
    await userEvent.click(offer)

    await waitFor(() => expect(screen.getByRole('button', { name: /cancel/i })).toBeDisabled())
    await userEvent.click(screen.getByTestId('dialog-dismiss'))
    expect(onOpenChange).not.toHaveBeenCalled()
  })
  // ---- Declaration (#1778 PR 3.10) ----------------------------------------

  it('keeps Start disabled with a valid code until the declaration is ticked', async () => {
    renderModal(sittingRow('remote'))
    await typeCode()
    expect(startButton()).toBeDisabled()
    await userEvent.click(checkbox())
    expect(startButton()).toBeEnabled()
  })

  it('re-disables Start when the declaration is unticked', async () => {
    renderModal(sittingRow('remote'))
    await typeCode()
    await userEvent.click(checkbox())
    await userEvent.click(checkbox())
    expect(startButton()).toBeDisabled()
  })

  it('keeps Start disabled for a short code even when the declaration is ticked', async () => {
    renderModal(sittingRow('remote'))
    await typeCode('ABCD')
    await userEvent.click(checkbox())
    expect(startButton()).toBeDisabled()
  })

  it('shows no checkbox, briefing or declaration for a legacy row, and starts without a version', async () => {
    mockStartInternalExam.mockResolvedValue({ success: true, sessionId: 'sess-1' })
    renderModal(LEGACY_ROW)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByText('Permitted materials')).not.toBeInTheDocument()
    expect(screen.queryByText(/I am the person named on this account/i)).not.toBeInTheDocument()
    await typeCode()
    expect(startButton()).toBeEnabled()
    await userEvent.click(startButton())
    await waitFor(() => expect(mockStartInternalExam).toHaveBeenCalledTimes(1))
    expect(mockStartInternalExam.mock.calls[0]?.[0]).toEqual({ code: 'ABCD2345' })
    expect(mockStartInternalExam.mock.calls[0]?.[0]).not.toHaveProperty('declarationVersion')
  })

  it('shows the 5 remote declaration items including the camera clause', () => {
    renderModal(sittingRow('remote'))
    expect(screen.getByText(/My camera is on and stays on/i)).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
  })

  it('shows the 4 in-person declaration items without the camera clause', () => {
    renderModal(sittingRow('in_person'))
    expect(screen.queryByText(/camera/i)).not.toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
  })

  it('renders the briefing grid for a sitting row', () => {
    renderModal(sittingRow('remote'))
    for (const label of ['Subject', 'Questions', 'Time limit', 'Pass mark', 'Mode']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    expect(screen.getByText('Permitted materials')).toBeInTheDocument()
    expect(screen.getByText('20')).toBeInTheDocument()
    expect(screen.getByText('60 minutes')).toBeInTheDocument()
    expect(screen.getByText('75%')).toBeInTheDocument()
    expect(screen.getByText('Calculator')).toBeInTheDocument()
  })

  it('omits the exam figures but still requires the declaration when briefing is null', async () => {
    renderModal(sittingRow('remote', { briefing: null }))
    expect(screen.queryByText('Questions')).not.toBeInTheDocument()
    expect(screen.queryByText('Time limit')).not.toBeInTheDocument()
    expect(screen.queryByText('Pass mark')).not.toBeInTheDocument()
    expect(screen.getByText('Permitted materials')).toBeInTheDocument()
    await typeCode()
    expect(startButton()).toBeDisabled()
    await userEvent.click(checkbox())
    expect(startButton()).toBeEnabled()
  })

  it.each([
    ['remote', 'remote-v1'],
    ['in_person', 'in-person-v1'],
  ] as const)('starts a %s row with declarationVersion %s', async (mode, version) => {
    mockStartInternalExam.mockResolvedValue({ success: true, sessionId: 'sess-1' })
    renderModal(sittingRow(mode))
    await typeCode()
    await userEvent.click(checkbox())
    await userEvent.click(startButton())
    await waitFor(() =>
      expect(mockStartInternalExam).toHaveBeenCalledWith({
        code: 'ABCD2345',
        declarationVersion: version,
      }),
    )
  })

  it('renders the invalid_declaration_version message in the alert', async () => {
    mockStartInternalExam.mockResolvedValue({
      success: false,
      error:
        'This code needs its own declaration. Reload the page, open the code from its exam in the list and try again.',
    })
    renderModal(sittingRow('remote'))
    await typeCode()
    await userEvent.click(checkbox())
    await userEvent.click(startButton())
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/needs its own declaration/i),
    )
  })

  it('resets the code and the tick when a different row opens', async () => {
    const { rerender, onOpenChange } = renderModal(sittingRow('remote'))
    await typeCode()
    await userEvent.click(checkbox())
    rerender(
      <CodeEntryModal
        open
        onOpenChange={onOpenChange}
        row={sittingRow('remote', { id: 'code-other' })}
      />,
    )
    expect((screen.getByTestId('code-input') as HTMLInputElement).value).toBe('')
    expect(checkbox()).not.toBeChecked()
  })

  it('unticks and shows the other declaration when the sitting mode changes on the same row id', async () => {
    const { rerender, onOpenChange } = renderModal(sittingRow('remote', { id: 'same-id' }))
    await typeCode()
    await userEvent.click(checkbox())
    expect(startButton()).toBeEnabled()
    rerender(
      <CodeEntryModal
        open
        onOpenChange={onOpenChange}
        row={sittingRow('in_person', { id: 'same-id' })}
      />,
    )
    expect(checkbox()).not.toBeChecked()
    expect(startButton()).toBeDisabled()
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(screen.queryByText(/camera/i)).not.toBeInTheDocument()
    expect((screen.getByTestId('code-input') as HTMLInputElement).value).toBe('ABCD2345')
  })

  it('sends the same declarationVersion on the blocked-start save-and-start retry', async () => {
    mockStartInternalExam
      .mockResolvedValueOnce({ success: false, error: 'Another session is active', blocked: true })
      .mockResolvedValueOnce({ success: true, sessionId: 'sess-abc' })
    mockGetActivePracticeSession.mockResolvedValue({
      success: true,
      session: { sessionId: 'blocker-1', subjectName: 'Meteorology' },
    })
    renderModal(sittingRow('in_person'))
    await typeCode()
    await userEvent.click(checkbox())
    await userEvent.click(startButton())
    const input = screen.getByTestId('code-input')
    const offer = await screen.findByRole('button', {
      name: /save quiz for later and start exam/i,
    })
    await waitFor(() => expect(input).toBeEnabled())
    await userEvent.click(offer)
    await waitFor(() => expect(mockStartInternalExam).toHaveBeenCalledTimes(2))
    expect(mockStartInternalExam).toHaveBeenNthCalledWith(1, {
      code: 'ABCD2345',
      declarationVersion: 'in-person-v1',
    })
    expect(mockStartInternalExam).toHaveBeenNthCalledWith(2, {
      code: 'ABCD2345',
      declarationVersion: 'in-person-v1',
    })
  })

  it('withdraws the save-and-start offer when the declaration is unticked', async () => {
    mockStartInternalExam.mockResolvedValueOnce({
      success: false,
      error: 'Another session is active',
      blocked: true,
    })
    mockGetActivePracticeSession.mockResolvedValue({
      success: true,
      session: { sessionId: 'blocker-1', subjectName: 'Meteorology' },
    })
    renderModal(sittingRow('remote'))
    await typeCode()
    await userEvent.click(checkbox())
    await userEvent.click(startButton())
    await screen.findByRole('button', { name: /save quiz for later and start exam/i })
    await waitFor(() => expect(checkbox()).not.toHaveAttribute('aria-disabled', 'true'))

    await userEvent.click(checkbox())

    expect(
      screen.queryByRole('button', { name: /save quiz for later and start exam/i }),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Another session is active')).not.toBeInTheDocument()
  })

  it('does not start when the declaration is unticked and the form is submitted', async () => {
    renderModal(sittingRow('remote'))
    await typeCode()
    await userEvent.click(checkbox())
    await userEvent.click(checkbox())
    fireEvent.submit(screen.getByTestId('code-entry-form'))
    expect(mockStartInternalExam).not.toHaveBeenCalled()
  })

  it('disables the declaration checkbox while the start is pending', async () => {
    mockStartInternalExam.mockReturnValue(new Promise(() => {}))
    renderModal(sittingRow('remote'))
    await typeCode()
    await userEvent.click(checkbox())
    await userEvent.click(startButton())
    await waitFor(() => expect(checkbox()).toHaveAttribute('aria-disabled', 'true'))
  })

  it('starts once when a sitting row form is submitted twice before the action resolves', async () => {
    mockStartInternalExam.mockReturnValue(new Promise(() => {}))
    renderModal(sittingRow('remote'))
    await typeCode()
    await userEvent.click(checkbox())
    const form = screen.getByTestId('code-entry-form')
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    await waitFor(() => expect(mockStartInternalExam).toHaveBeenCalledTimes(1))
  })
})

describe('CodeEntryModal initial focus', () => {
  it('focuses the code input without scrolling', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    renderModal(sittingRow())
    const input = screen.getByTestId('code-input')
    expect(focus.mock.instances).toContain(input)
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    focus.mockRestore()
  })
})

describe('focusCodeInput', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function mountInDialog() {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.tabIndex = -1
    const input = document.createElement('input')
    dialog.appendChild(input)
    document.body.appendChild(dialog)
    return { dialog, input }
  }

  it('returns the dialog when the open type is unknown and the pointer is coarse', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    )
    const { dialog, input } = mountInDialog()
    expect(focusCodeInput({ current: input })()).toBe(dialog)
    expect(document.activeElement).not.toBe(input)
    dialog.remove()
  })

  it('focuses the input when the open type is unknown and the pointer is fine', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    )
    const input = document.createElement('input')
    document.body.appendChild(input)
    expect(focusCodeInput({ current: input })()).toBe(false)
    expect(document.activeElement).toBe(input)
    input.remove()
  })

  it.each([['mouse'], ['']])('focuses the input on %j open', (openType) => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    expect(focusCodeInput({ current: input })(openType)).toBe(false)
    expect(document.activeElement).toBe(input)
    input.remove()
  })

  it('returns the dialog on touch', () => {
    const { dialog, input } = mountInDialog()
    expect(focusCodeInput({ current: input })('touch')).toBe(dialog)
    expect(document.activeElement).not.toBe(input)
    dialog.remove()
  })

  it('returns true on touch without a dialog ancestor', () => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    expect(focusCodeInput({ current: input })('touch')).toBe(true)
    expect(document.activeElement).not.toBe(input)
    input.remove()
  })
})
