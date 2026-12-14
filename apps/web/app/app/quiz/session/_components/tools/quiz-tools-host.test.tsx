import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from '../../_hooks/tools/use-quiz-tools'
import { QuizToolsHost } from './quiz-tools-host'
import { QuizToolbox } from './toolbox'

type Tools = ReturnType<typeof useQuizTools>
let tools: Tools
let outsideKeys: string[]

function Harness({ withLayout = false }: { withLayout?: boolean }) {
  tools = useQuizTools()
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: test spy on bubbled keys
    <div onKeyDown={(e) => outsideKeys.push(e.key)}>
      {withLayout && (
        <>
          <div data-quiz-column="" data-testid="column" />
          <aside data-quiz-rail="" data-testid="rail" />
        </>
      )}
      <QuizToolbox tools={tools} />
      <button type="button">elsewhere</button>
      <QuizToolsHost tools={tools} />
    </div>
  )
}

const rect = (left: number, right: number, top: number, bottom: number) =>
  ({
    left,
    right,
    top,
    bottom,
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  }) as DOMRect

function stubMedia(desktop: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: desktop,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

const toggle = () => screen.getByRole('button', { name: 'Calculator' })
const dialog = () => screen.getByRole('dialog', { name: 'Calculator' })
const closeViaButton = () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))
const typeIn = (...keys: string[]) => {
  for (const key of keys) fireEvent.keyDown(dialog(), { key })
}

const CAPTURE_METHODS = ['setPointerCapture', 'releasePointerCapture', 'hasPointerCapture'] as const
let savedCapture: Array<[(typeof CAPTURE_METHODS)[number], PropertyDescriptor | undefined]>

beforeEach(() => {
  outsideKeys = []
  stubMedia(true)
  savedCapture = CAPTURE_METHODS.map((m) => [
    m,
    Object.getOwnPropertyDescriptor(HTMLElement.prototype, m),
  ])
  Object.assign(HTMLElement.prototype, {
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const [m, d] of savedCapture) {
    if (d) Object.defineProperty(HTMLElement.prototype, m, d)
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[m]
  }
})

describe('QuizToolsHost window', () => {
  it('opens a non-modal dialog labelled Calculator from the toolbox button', () => {
    render(<Harness />)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(toggle())
    expect(dialog()).not.toHaveAttribute('aria-modal')
    expect(dialog()).toHaveAttribute('data-quiz-tool')
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
  })

  it('closes on a second click of the toolbox button and returns focus to it even when it was not focused at open', () => {
    render(<Harness />)
    expect(document.activeElement).not.toBe(toggle())
    fireEvent.click(toggle())
    fireEvent.click(toggle())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    expect(document.activeElement).toBe(toggle())
  })

  it('returns focus to the toolbox button on Escape even when it was not focused at open', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    fireEvent.keyDown(dialog(), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(toggle())
  })

  it('closes with the Close button, collapses the toolbox button and returns focus to it', () => {
    render(<Harness />)
    toggle().focus()
    fireEvent.click(toggle())
    closeViaButton()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    expect(document.activeElement).toBe(toggle())
  })

  it('moves focus into the window on open', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    expect(dialog().contains(document.activeElement)).toBe(true)
  })

  it('sits on the tools layer, fixed, outside the question column', () => {
    render(<Harness withLayout />)
    fireEvent.click(toggle())
    expect(dialog()).toHaveClass('z-tools', 'fixed')
    expect(screen.getByTestId('column')).not.toContainElement(dialog())
  })

  it('has a Close button that closes the window', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('fills the screen below the sm breakpoint', () => {
    stubMedia(false)
    render(<Harness />)
    fireEvent.click(toggle())
    expect(dialog()).toHaveClass('inset-0')
  })
})

describe('QuizToolsHost keyboard', () => {
  it('closes on Escape with focus in the window and focuses the toolbox button', () => {
    render(<Harness />)
    toggle().focus()
    fireEvent.click(toggle())
    fireEvent.keyDown(dialog(), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(toggle())
  })

  it('stays open on Escape pressed outside the window', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    fireEvent.keyDown(screen.getByRole('button', { name: 'elsewhere' }), { key: 'Escape' })
    expect(dialog()).toBeInTheDocument()
  })

  it('evaluates typed 2+3 and Enter to 5', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    typeIn('2', '+', '3', 'Enter')
    expect(screen.getByTestId('calculator-result')).toHaveTextContent('5')
  })

  it('deletes one token on Backspace and clears all on Delete', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    typeIn('2', '+', '3', 'Backspace')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('2+')
    typeIn('Delete')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('')
  })

  it('keeps q and e from being treated as calculator input', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    typeIn('q', 'e')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent('')
  })
})

describe('QuizToolsHost state', () => {
  it('keeps input and result after close and reopen', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    typeIn('2', '+', '3', 'Enter')
    closeViaButton()
    fireEvent.click(toggle())
    expect(screen.getByTestId('calculator-result')).toHaveTextContent('5')
  })

  it('reopens at the last position it was moved to', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    act(() => tools.moveCalculator({ x: 120, y: 90 }))
    closeViaButton()
    fireEvent.click(toggle())
    expect(dialog().style.left).toBe('120px')
    expect(dialog().style.top).toBe('90px')
  })

  it('ignores a non-finite position', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    act(() => tools.moveCalculator({ x: 120, y: 90 }))
    act(() => tools.moveCalculator({ x: Number.NaN, y: 10 }))
    expect(dialog().style.left).toBe('120px')
    expect(dialog().style.top).toBe('90px')
  })
})

describe('QuizToolsHost placement', () => {
  function stubLayout(column: DOMRect, rail: DOMRect) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.hasAttribute('data-quiz-column')) return column
      if (this.hasAttribute('data-quiz-rail')) return rail
      return rect(0, 0, 0, 0)
    })
  }

  it('opens left of the question column, top aligned with it, when there is room', () => {
    vi.stubGlobal('innerWidth', 1280)
    vi.stubGlobal('innerHeight', 900)
    stubLayout(rect(700, 1000, 100, 800), rect(1024, 1200, 100, 800))
    render(<Harness withLayout />)
    fireEvent.click(toggle())
    expect(dialog().style.top).toBe('100px')
    expect(Number.parseFloat(dialog().style.left)).toBeLessThanOrEqual(700 - 24)
  })

  it('opens in the bottom-right area when there is no room left of the column', () => {
    vi.stubGlobal('innerWidth', 1280)
    vi.stubGlobal('innerHeight', 900)
    stubLayout(rect(40, 1000, 100, 800), rect(1024, 1200, 100, 800))
    render(<Harness withLayout />)
    fireEvent.click(toggle())
    expect(Number.parseFloat(dialog().style.left)).toBeGreaterThan(1000)
    expect(Number.parseFloat(dialog().style.top)).toBeGreaterThan(100)
  })
})

describe('QuizToolsHost dragging', () => {
  function openAt(x: number, y: number) {
    render(<Harness />)
    fireEvent.click(toggle())
    act(() => tools.moveCalculator({ x, y }))
  }
  const title = () => screen.getByRole('heading', { name: 'Calculator' })

  it('moves the window with the title bar', () => {
    openAt(100, 100)
    fireEvent.pointerDown(title(), { pointerId: 1, clientX: 200, clientY: 200 })
    fireEvent.pointerMove(title(), { pointerId: 1, clientX: 240, clientY: 230 })
    fireEvent.pointerUp(title(), { pointerId: 1, clientX: 240, clientY: 230 })
    expect(dialog().style.left).toBe('140px')
    expect(dialog().style.top).toBe('130px')
  })

  it('does not start a drag from the close button', () => {
    openAt(100, 100)
    const close = screen.getByRole('button', { name: 'Close' })
    fireEvent.pointerDown(close, { pointerId: 1, clientX: 200, clientY: 200 })
    fireEvent.pointerMove(title(), { pointerId: 1, clientX: 260, clientY: 260 })
    expect(dialog().style.left).toBe('100px')
    expect(dialog().style.top).toBe('100px')
  })

  it('keeps the title bar inside the viewport while dragging', () => {
    openAt(100, 100)
    fireEvent.pointerDown(title(), { pointerId: 1, clientX: 200, clientY: 200 })
    fireEvent.pointerMove(title(), { pointerId: 1, clientX: 9000, clientY: 9000 })
    expect(Number.parseFloat(dialog().style.left)).toBeLessThanOrEqual(window.innerWidth)
    expect(Number.parseFloat(dialog().style.top)).toBeLessThanOrEqual(window.innerHeight - 40)
  })

  it('pulls the window back into view when the viewport shrinks', () => {
    openAt(900, 500)
    vi.stubGlobal('innerWidth', 400)
    vi.stubGlobal('innerHeight', 300)
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(Number.parseFloat(dialog().style.left)).toBeLessThanOrEqual(400)
    expect(Number.parseFloat(dialog().style.top)).toBeLessThanOrEqual(260)
  })
})

describe('QuizToolsHost native button activation', () => {
  const key = (name: string) => screen.getByRole('button', { name })

  it('closes the window on Enter with focus on the Close button', async () => {
    render(<Harness />)
    fireEvent.click(toggle())
    key('Close').focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('evaluates the entry once on Enter after clicking keypad 7', async () => {
    render(<Harness />)
    fireEvent.click(toggle())
    await userEvent.click(key('7'))
    await userEvent.keyboard('{Enter}')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent(/^7$/)
    expect(screen.getByTestId('calculator-result')).toHaveTextContent(/^7$/)
  })

  it('evaluates 1+2 to 3 on Enter with focus on the clicked keypad 2, without inserting another 2', async () => {
    render(<Harness />)
    fireEvent.click(toggle())
    await userEvent.click(key('1'))
    await userEvent.click(key('+'))
    await userEvent.click(key('2'))
    await userEvent.keyboard('{Enter}')
    expect(screen.getByTestId('calculator-result')).toHaveTextContent(/^3$/)
    expect(screen.getByTestId('calculator-input')).toHaveTextContent(/^1\+2$/)
  })

  it('inserts 7 once on Space with focus on keypad 7', async () => {
    render(<Harness />)
    fireEvent.click(toggle())
    key('7').focus()
    await userEvent.keyboard(' ')
    expect(screen.getByTestId('calculator-input')).toHaveTextContent(/^7$/)
  })

  it('evaluates once on Enter with focus on keypad =', async () => {
    render(<Harness />)
    fireEvent.click(toggle())
    typeIn('2', '+', '3')
    key('=').focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByTestId('calculator-result')).toHaveTextContent(/^5$/)
  })

  it('evaluates on Enter with focus on the window root', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    typeIn('2', '+', '3')
    dialog().focus()
    typeIn('Enter')
    expect(screen.getByTestId('calculator-result')).toHaveTextContent('5')
  })
})

describe('QuizToolsHost title bar below sm', () => {
  it('stores no position when the title bar is dragged on a small screen', () => {
    render(<Harness />)
    fireEvent.click(toggle())
    act(() => tools.moveCalculator({ x: 100, y: 100 }))
    closeViaButton()
    stubMedia(false)
    fireEvent.click(toggle())
    const title = screen.getByRole('heading', { name: 'Calculator' })
    fireEvent.pointerDown(title, { pointerId: 1, clientX: 200, clientY: 200 })
    fireEvent.pointerMove(title, { pointerId: 1, clientX: 240, clientY: 230 })
    fireEvent.pointerUp(title, { pointerId: 1, clientX: 240, clientY: 230 })
    closeViaButton()
    stubMedia(true)
    fireEvent.click(toggle())
    expect(dialog().style.left).toBe('100px')
    expect(dialog().style.top).toBe('100px')
  })
})
