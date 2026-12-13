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
