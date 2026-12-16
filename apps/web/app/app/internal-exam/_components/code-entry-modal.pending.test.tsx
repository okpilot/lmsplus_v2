import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
import { CodeEntryModal } from './code-entry-modal'

const BASE_ROW: AvailableInternalExam = {
  id: 'code-base',
  subjectId: 'subj-1',
  subjectName: 'Air Law',
  subjectShort: 'ALW',
  issuedAt: '2026-11-29T09:00:00.000Z',
  admitted: true,
  briefing: { totalQuestions: 20, timeLimitSeconds: 3600, passMark: 75 },
  sitting: {
    id: 'sit-1',
    scheduledAt: '2026-11-29T09:00:00.000Z',
    mode: 'remote',
    status: 'open',
    permittedMaterials: 'Calculator',
  },
}

function renderModal(row: AvailableInternalExam = BASE_ROW, open = true) {
  const onOpenChange = vi.fn()
  const utils = render(<CodeEntryModal open={open} onOpenChange={onOpenChange} row={row} />)
  return { ...utils, onOpenChange }
}

const checkbox = () =>
  screen.getByRole('checkbox', { name: /I have read and accept these conditions\./i })
const startButton = () => screen.getByRole('button', { name: /start exam/i })

// Own file: a never-settling start in another case keeps every later transition in this worker pending.
describe('CodeEntryModal blocked start timing', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    Element.prototype.scrollIntoView = vi.fn()
    mockSaveBlocking.mockResolvedValue({ success: true })
  })

  it('never shows the message or the offer while the code input is disabled by a pending start', async () => {
    mockStartInternalExam.mockResolvedValueOnce({
      success: false,
      error: 'Another session is active',
      blocked: true,
    })
    mockGetActivePracticeSession.mockResolvedValue({
      success: true,
      session: { sessionId: 'blocker-1', subjectName: 'Meteorology' },
    })
    renderModal()
    const input = screen.getByTestId('code-input') as HTMLInputElement
    await userEvent.type(input, 'ABCD2345')
    await userEvent.click(checkbox())

    const violations: string[] = []
    const observer = new MutationObserver(() => {
      if (!input.disabled) return
      if (screen.queryByText('Another session is active')) violations.push('message')
      if (screen.queryByRole('button', { name: /save quiz for later and start exam/i })) {
        violations.push('offer')
      }
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true })
    await userEvent.click(startButton())
    await screen.findByRole('button', { name: /save quiz for later and start exam/i })
    await waitFor(() => expect(input).toBeEnabled())
    observer.disconnect()

    expect(violations).toEqual([])
    expect(screen.getByText('Another session is active')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /cancel/i })).toBeEnabled()
  })

  it('keeps the offer visible with its button disabled while the open practice quiz is being saved', async () => {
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
    await userEvent.click(checkbox())
    await userEvent.click(startButton())
    const offer = await screen.findByRole('button', {
      name: /save quiz for later and start exam/i,
    })
    await waitFor(() => expect(input).toBeEnabled())
    await userEvent.click(offer)

    const saving = await screen.findByRole('button', {
      name: /save quiz for later and start exam|saving/i,
    })
    expect(saving).toBeDisabled()
    expect(screen.getByText('Another session is active')).toBeInTheDocument()
  })
})
