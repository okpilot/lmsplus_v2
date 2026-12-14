import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FigureAnnotationBar } from './figure-annotation-bar'

afterEach(cleanup)

function setup(over: Partial<{ canUndo: boolean; canRedo: boolean; canClear: boolean }> = {}) {
  const p = {
    ink: { shape: 'pen', colour: 'red' } satisfies ComponentProps<
      typeof FigureAnnotationBar
    >['ink'],
    onInk: vi.fn(),
    canUndo: true,
    canRedo: true,
    canClear: true,
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onClear: vi.fn(),
    ...over,
  }
  render(<FigureAnnotationBar {...p} />)
  return p
}

describe('FigureAnnotationBar', () => {
  it('is a named toolbar with named shape and colour groups', () => {
    setup()
    const bar = screen.getByRole('toolbar', { name: 'Drawing tools' })
    expect(within(bar).getByRole('group', { name: 'Shape' })).toBeInTheDocument()
    expect(within(bar).getByRole('group', { name: 'Colour' })).toBeInTheDocument()
  })

  it('shows the chosen shape and colour as pressed', () => {
    setup()
    expect(screen.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Ellipse' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Red' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('reports a new colour and a new shape', async () => {
    const p = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Green' }))
    expect(p.onInk).toHaveBeenCalledWith({ colour: 'green' })
    await userEvent.click(screen.getByRole('button', { name: 'Rectangle' }))
    expect(p.onInk).toHaveBeenCalledWith({ shape: 'rect' })
  })

  it('calls Undo, Redo and Clear from their buttons', async () => {
    const p = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await userEvent.click(screen.getByRole('button', { name: 'Redo' }))
    await userEvent.click(screen.getByRole('button', { name: 'Clear all marks' }))
    expect([
      p.onUndo.mock.calls.length,
      p.onRedo.mock.calls.length,
      p.onClear.mock.calls.length,
    ]).toEqual([1, 1, 1])
  })

  it('marks Undo, Redo and Clear unavailable but focusable when they have nothing to do', () => {
    setup({ canUndo: false, canRedo: false, canClear: false })
    for (const name of ['Undo', 'Redo', 'Clear all marks']) {
      const b = screen.getByRole('button', { name })
      expect(b).toHaveAttribute('aria-disabled', 'true')
      expect(b).not.toHaveAttribute('disabled')
      expect(b.className).toContain('aria-disabled:opacity-disabled')
    }
  })

  it('offers the Eraser as a fifth shape tool that shows pressed when chosen', async () => {
    const p = setup()
    const group = screen.getByRole('group', { name: 'Shape' })
    expect(within(group).getAllByRole('button')).toHaveLength(5)
    for (const name of ['Pen', 'Line', 'Rectangle', 'Ellipse', 'Eraser'])
      expect(within(group).getByRole('button', { name })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Eraser' })).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(screen.getByRole('button', { name: 'Eraser' }))
    expect(p.onInk).toHaveBeenCalledWith({ shape: 'eraser' })
  })

  it('shows the Eraser as pressed and the pen as not pressed while it is chosen', () => {
    render(
      <FigureAnnotationBar
        ink={{ shape: 'eraser', colour: 'red' }}
        onInk={vi.fn()}
        canUndo
        canRedo
        canClear
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onClear={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Eraser' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('draws Clear all marks with a bin icon, not the eraser icon', () => {
    setup()
    const clear = screen.getByRole('button', { name: 'Clear all marks' })
    expect(clear.querySelector('svg')?.getAttribute('class')).toContain('lucide-trash-2')
    expect(clear.querySelector('.lucide-eraser')).toBeNull()
    const eraser = screen.getByRole('button', { name: 'Eraser' })
    expect(eraser.querySelector('svg')?.getAttribute('class')).toContain('lucide-eraser')
  })
})
