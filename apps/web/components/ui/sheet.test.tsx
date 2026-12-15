import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Sheet, SheetBody, SheetContent, SheetFooter, SheetTitle } from './sheet'

function renderSheet(props: Parameters<typeof SheetContent>[0] = {}) {
  return render(
    <Sheet open>
      <SheetContent {...props}>
        <SheetTitle>Title</SheetTitle>
        <SheetBody>Body</SheetBody>
        <SheetFooter>Footer</SheetFooter>
      </SheetContent>
    </Sheet>,
  )
}

describe('SheetContent', () => {
  it('floats with a shadow and carries its slot', () => {
    renderSheet()
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('shadow-overlay')
    expect(dialog).toHaveAttribute('data-slot', 'sheet-content')
  })

  it('dims the page with the shared scrim overlay', () => {
    renderSheet()
    expect(document.querySelector('[data-slot="dialog-overlay"]')).toHaveClass('bg-scrim')
  })

  it('opens on the right edge by default', () => {
    renderSheet()
    expect(screen.getByRole('dialog')).toHaveClass('right-0', 'inset-y-0')
  })

  it.each([
    ['top', ['inset-x-0', 'top-0']],
    ['bottom', ['inset-x-0', 'bottom-0']],
    ['left', ['inset-y-0', 'left-0']],
    ['right', ['inset-y-0', 'right-0']],
    ['full', ['inset-0']],
  ] as const)('anchors the %s side', (side, classes) => {
    renderSheet({ side })
    expect(screen.getByRole('dialog')).toHaveClass(...classes)
  })

  it('shows a labelled close button by default', () => {
    renderSheet()
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close).toHaveAttribute('data-slot', 'sheet-close')
  })

  it('hides the close button when showCloseButton is false', () => {
    renderSheet({ showCloseButton: false })
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
  })

  it('merges a supplied className', () => {
    renderSheet({ className: 'bg-red-500' })
    expect(screen.getByRole('dialog')).toHaveClass('bg-red-500')
  })
})

describe('Sheet parts', () => {
  it('renders title, body and footer with their slots', () => {
    renderSheet()
    expect(screen.getByText('Title')).toHaveAttribute('data-slot', 'sheet-title')
    expect(screen.getByText('Body')).toHaveAttribute('data-slot', 'sheet-body')
    expect(screen.getByText('Footer')).toHaveAttribute('data-slot', 'sheet-footer')
  })

  it('scrolls the body', () => {
    renderSheet()
    expect(screen.getByText('Body')).toHaveClass('overflow-y-auto', 'flex-1')
  })
})
