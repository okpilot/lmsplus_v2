import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { AnswerDock, AnswerDockProvider, AnswerSlot } from './answer-dock'

afterEach(cleanup)

function Harness({ showCard }: Readonly<{ showCard: boolean }>) {
  return (
    <AnswerDockProvider>
      <div data-testid="page">
        <AnswerDock>
          <input data-testid="draft" />
        </AnswerDock>
      </div>
      {showCard && (
        <div data-testid="card">
          <AnswerSlot />
        </div>
      )}
    </AnswerDockProvider>
  )
}

describe('answer dock', () => {
  it('renders the answer control once, on the page, when no card is open', () => {
    render(<Harness showCard={false} />)
    expect(screen.getAllByTestId('draft')).toHaveLength(1)
    expect(screen.getByTestId('page')).toContainElement(screen.getByTestId('draft'))
  })

  it('moves the same answer control into the card slot and back, keeping the typed draft', async () => {
    const { rerender } = render(<Harness showCard={false} />)
    const input = screen.getByTestId('draft') as HTMLInputElement
    await userEvent.type(input, 'abc')
    rerender(<Harness showCard />)
    expect(screen.getAllByTestId('draft')).toHaveLength(1)
    expect(screen.getByTestId('card')).toContainElement(input)
    expect(screen.getByTestId('draft')).toBe(input)
    expect(input.value).toBe('abc')
    rerender(<Harness showCard={false} />)
    expect(screen.getByTestId('page')).toContainElement(input)
    expect(screen.getByTestId('draft')).toBe(input)
    expect(input.value).toBe('abc')
  })

  it('returns the answer control to the page when the whole card unmounts with it moved', () => {
    const { rerender } = render(<Harness showCard />)
    const input = screen.getByTestId('draft')
    expect(screen.getByTestId('card')).toContainElement(input)
    expect(() => rerender(<Harness showCard={false} />)).not.toThrow()
    expect(screen.getByTestId('page')).toContainElement(input)
  })

  it('unmounts without error while the control sits in the card', () => {
    const { unmount } = render(<Harness showCard />)
    expect(screen.getByTestId('card')).toContainElement(screen.getByTestId('draft'))
    expect(() => unmount()).not.toThrow()
  })

  it('renders in place with no provider', () => {
    render(
      <div data-testid="page">
        <AnswerDock>
          <input data-testid="draft" />
        </AnswerDock>
      </div>,
    )
    expect(screen.getByTestId('page')).toContainElement(screen.getByTestId('draft'))
  })

  it('does not throw when a slot is set and no answer dock is rendered', () => {
    expect(() =>
      render(
        <AnswerDockProvider>
          <AnswerSlot />
        </AnswerDockProvider>,
      ),
    ).not.toThrow()
    expect(screen.queryByTestId('draft')).toBeNull()
  })
})
