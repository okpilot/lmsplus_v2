import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnswerDock, AnswerDockProvider, AnswerSlot } from '../../answer-dock'
import { FigureCard } from './figure-card'

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function mount(desktop: boolean) {
  const onClose = vi.fn()
  render(
    <AnswerDockProvider>
      <AnswerDock>
        <input data-testid="draft" />
      </AnswerDock>
      <FigureCard
        questionNumber={7}
        summary="Stem"
        pos={{ x: 0, y: 0 }}
        minimised={false}
        desktop={desktop}
        onMove={vi.fn()}
        onMinimised={vi.fn()}
        onClose={onClose}
      >
        <AnswerSlot />
      </FigureCard>
    </AnswerDockProvider>,
  )
  return { onClose, input: screen.getByTestId('draft') }
}

describe('figure card Escape on a docked answer control', () => {
  it('closes the phone card once and keeps Escape from reaching document listeners', async () => {
    const outer = vi.fn()
    const { onClose, input } = mount(false)
    expect(screen.getByRole('group', { name: 'Question' })).toContainElement(input)
    document.addEventListener('keydown', outer)
    input.focus()
    await userEvent.keyboard('{Escape}')
    document.removeEventListener('keydown', outer)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(outer).toHaveBeenCalledTimes(0)
  })

  it('does not close the desktop card on Escape pressed in the docked answer control', async () => {
    const { onClose, input } = mount(true)
    expect(screen.getByRole('group', { name: 'Question' })).toContainElement(input)
    input.focus()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(0)
  })
})
