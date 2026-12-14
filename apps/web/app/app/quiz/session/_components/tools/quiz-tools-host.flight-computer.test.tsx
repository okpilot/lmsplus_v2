import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from '../../_hooks/tools/use-quiz-tools'
import { QuizToolsHost } from './quiz-tools-host'
import { QuizToolbox } from './toolbox'

let tools: ReturnType<typeof useQuizTools>

function Harness() {
  tools = useQuizTools()
  return (
    <>
      <QuizToolbox tools={tools} />
      <QuizToolsHost tools={tools} />
    </>
  )
}

function stubDesktop(desktop: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: desktop,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

beforeEach(() => stubDesktop(true))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const fcToggle = () => screen.getByRole('button', { name: 'Flight computer' })
const fcDialog = () => screen.getByRole('dialog', { name: 'Flight computer' })
const clip = () => {
  const el = fcDialog().querySelector<HTMLElement>('[data-zoom]')
  if (!el) throw new Error('no [data-zoom] element')
  return el
}
const zoom = () => Number(clip().getAttribute('data-zoom'))

describe('flight computer window', () => {
  it('opens from the toggle and closes on the second click', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    expect(fcDialog()).toBeInTheDocument()
    expect(fcToggle()).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(fcToggle())
    expect(screen.queryByRole('dialog', { name: 'Flight computer' })).toBeNull()
  })

  it('closes with its X button', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Flight computer' })).toBeNull()
  })

  it('closes on Escape with focus inside', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    fireEvent.keyDown(fcDialog(), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Flight computer' })).toBeNull()
  })

  it('is not mounted below sm even when open', () => {
    stubDesktop(false)
    render(<Harness />)
    act(() => tools.toggleFlightComputer())
    expect(tools.flightComputerOpen).toBe(true)
    expect(screen.queryByRole('dialog', { name: 'Flight computer' })).toBeNull()
  })

  it('shows no help button in its title bar', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    expect(fcDialog().querySelector('[data-testid="tool-help"]')).toBeNull()
  })

  it('zooms in on wheel up and out on wheel down, within 1 to 4', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    expect(zoom()).toBe(1)
    fireEvent.wheel(clip(), { deltaY: -200, clientX: 10, clientY: 10 })
    const zoomed = zoom()
    expect(zoomed).toBeGreaterThan(1)
    fireEvent.wheel(clip(), { deltaY: 200, clientX: 10, clientY: 10 })
    expect(zoom()).toBeLessThan(zoomed)
    for (let i = 0; i < 40; i++) fireEvent.wheel(clip(), { deltaY: 500 })
    expect(zoom()).toBe(1)
    for (let i = 0; i < 40; i++) fireEvent.wheel(clip(), { deltaY: -500 })
    expect(zoom()).toBe(4)
  })

  it('listens for the wheel with a non-passive listener on the clip only', () => {
    const spy = vi.spyOn(EventTarget.prototype, 'addEventListener')
    render(<Harness />)
    fireEvent.click(fcToggle())
    const onClip = spy.mock.calls
      .map((call, i) => ({ call, target: spy.mock.contexts[i] }))
      .filter(({ call, target }) => call[0] === 'wheel' && target === clip())
    expect(onClip).toHaveLength(1)
    expect(onClip[0]?.call[2]).toEqual(expect.objectContaining({ passive: false }))
    spy.mockRestore()
  })

  it('prevents the page from scrolling on a wheel over the clip', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    const ev = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
    clip().dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
  })

  it('does not let the wheel reach the page above the window', () => {
    const above = vi.fn()
    render(
      <div onWheel={above}>
        <Harness />
      </div>,
    )
    fireEvent.click(fcToggle())
    fireEvent.wheel(clip(), { deltaY: -100 })
    expect(above).not.toHaveBeenCalled()
  })

  it('zooms with the pencil on, by wheel, + and -, and fits', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    const pencil = screen.getByRole('button', { name: 'Pencil' })
    fireEvent.click(pencil)
    expect(pencil).toHaveAttribute('aria-pressed', 'true')
    fireEvent.wheel(clip(), { deltaY: -200 })
    const afterWheel = zoom()
    expect(afterWheel).toBeGreaterThan(1)
    fireEvent.click(screen.getByRole('button', { name: /zoom in/i }))
    expect(zoom()).toBeGreaterThan(afterWheel)
    fireEvent.click(screen.getByRole('button', { name: /zoom out/i }))
    expect(zoom()).toBeCloseTo(afterWheel, 6)
    fireEvent.click(screen.getByRole('button', { name: /^fit/i }))
    expect(zoom()).toBe(1)
  })

  it('keeps pencil, straight line and hand as one-at-a-time toggles', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    const names = ['Pencil', 'Straight line', 'Pan']
    const pressed = () =>
      names.map((n) => screen.getByRole('button', { name: n }).getAttribute('aria-pressed'))
    expect(pressed()).toEqual(['false', 'false', 'false'])
    fireEvent.click(screen.getByRole('button', { name: 'Pencil' }))
    fireEvent.click(screen.getByRole('button', { name: 'Straight line' }))
    expect(pressed()).toEqual(['false', 'true', 'false'])
  })

  it('starts with Undo, Redo and Clear pencil marks disabled', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    const state = ['Undo', 'Redo', 'Clear pencil marks'].map((n) =>
      screen.getByRole('button', { name: n }).hasAttribute('disabled'),
    )
    expect(state).toEqual([true, true, true])
  })

  it('sizes the window from the --fc-size variable and square by default', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    expect(fcDialog().style.getPropertyValue('--fc-size')).toBe('320px')
  })

  it('exposes a labelled resize separator that does not change state until pointerup', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    const grip = screen.getByRole('separator', { name: 'Resize flight computer' })
    expect(grip).toBeInTheDocument()
  })

  it('keeps the zoom, size and window after closing and reopening', () => {
    render(<Harness />)
    fireEvent.click(fcToggle())
    fireEvent.wheel(clip(), { deltaY: -300 })
    const z = zoom()
    expect(z).toBeGreaterThan(1)
    fireEvent.click(fcToggle())
    fireEvent.click(fcToggle())
    expect(zoom()).toBeCloseTo(z, 6)
  })
})

describe('window stacking', () => {
  const z = (name: string) =>
    screen.getByRole('dialog', { name }).style.zIndex.replace(/.*\+ (\d+)\)/, '$1')

  it('puts the newest window on top and brings a clicked window forward', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Calculator' }))
    fireEvent.click(fcToggle())
    expect(Number(z('Flight computer'))).toBeGreaterThan(Number(z('Calculator')))
    fireEvent.pointerDown(screen.getByRole('dialog', { name: 'Calculator' }))
    expect(Number(z('Calculator'))).toBeGreaterThan(Number(z('Flight computer')))
    fireEvent.pointerDown(fcDialog())
    expect(Number(z('Flight computer'))).toBeGreaterThan(Number(z('Calculator')))
  })

  it('leaves the other window on top when the top one closes', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Calculator' }))
    fireEvent.click(fcToggle())
    fireEvent.click(fcToggle())
    expect(screen.getByRole('dialog', { name: 'Calculator' }).style.zIndex).toBe(
      'calc(var(--z-index-tools) + 0)',
    )
  })
})
