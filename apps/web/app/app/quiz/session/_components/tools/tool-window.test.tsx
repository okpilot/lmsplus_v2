import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from '../../_hooks/tools/use-quiz-tools'
import { QuizToolsHost } from './quiz-tools-host'
import { QuizToolbox } from './toolbox'

function Harness() {
  const tools = useQuizTools()
  return (
    <>
      <QuizToolbox tools={tools} />
      <QuizToolsHost tools={tools} />
    </>
  )
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: false,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function openCalculator() {
  render(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'Calculator' }))
  return screen.getByRole('dialog', { name: 'Calculator' })
}

describe('calculator window body', () => {
  it('lets the keypad fill the height below sm and scroll on short screens', () => {
    const dialog = openCalculator()
    const body = screen.getByRole('button', { name: '=' }).closest('.overflow-y-auto')
    expect(body?.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['max-sm:flex', 'max-sm:flex-col', 'flex-1', 'overflow-y-auto']),
    )
    expect(dialog.contains(body)).toBe(true)
  })

  it('keeps the title bar outside the scrolling body', () => {
    openCalculator()
    const body = screen.getByRole('button', { name: '=' }).closest('.overflow-y-auto')
    expect(body?.contains(screen.getByRole('heading', { name: 'Calculator' }))).toBe(false)
  })
})

function stubDesktop(desktop: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: desktop,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

function focusables(dialog: HTMLElement): HTMLElement[] {
  return Array.from(
    dialog.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true')
}

function at(list: HTMLElement[], index: number): HTMLElement {
  const el = list.at(index)
  if (!el) throw new Error('missing focusable')
  return el
}

describe('calculator window modality below sm', () => {
  it('is announced as a modal dialog on a phone', () => {
    const dialog = openCalculator()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
  })

  it('wraps Tab from the last control to the first (Close) on a phone', () => {
    const dialog = openCalculator()
    const list = focusables(dialog)
    const first = at(list, 0)
    const last = at(list, -1)
    expect(first.getAttribute('aria-label') ?? first.textContent).toMatch(/close/i)
    last.focus()
    const notPrevented = fireEvent.keyDown(last, { key: 'Tab' })
    expect(notPrevented).toBe(false)
    expect(document.activeElement).toBe(first)
  })

  it('wraps Shift+Tab from the first control (Close) to the last on a phone', () => {
    const dialog = openCalculator()
    const list = focusables(dialog)
    at(list, 0).focus()
    const notPrevented = fireEvent.keyDown(at(list, 0), { key: 'Tab', shiftKey: true })
    expect(notPrevented).toBe(false)
    expect(document.activeElement).toBe(at(list, -1))
  })

  it('moves Shift+Tab from the window root to the last control on a phone', () => {
    const dialog = openCalculator()
    const list = focusables(dialog)
    dialog.focus()
    expect(document.activeElement).toBe(dialog)
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(at(list, -1))
  })

  it('leaves Tab to the browser on a middle control on a phone', () => {
    const dialog = openCalculator()
    const list = focusables(dialog)
    at(list, 1).focus()
    expect(fireEvent.keyDown(at(list, 1), { key: 'Tab' })).toBe(true)
  })
})

describe('calculator window on desktop', () => {
  it('stays non-modal and does not trap Tab', () => {
    stubDesktop(true)
    const dialog = openCalculator()
    expect(dialog.hasAttribute('aria-modal')).toBe(false)
    const list = focusables(dialog)
    const last = at(list, -1)
    last.focus()
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(true)
    expect(document.activeElement).toBe(last)
  })
})
