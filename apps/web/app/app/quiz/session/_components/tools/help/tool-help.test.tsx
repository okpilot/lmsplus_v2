import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToolHelp } from './tool-help'

function stubDesktop(desktop: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: desktop,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const trigger = () => screen.getByRole('button', { name: 'How to use the tools' })
const card = () => screen.getByTestId('tool-help-card')
const SECTIONS = [
  'Windows',
  'Chart',
  'Protractor',
  'Dividers',
  'Flight computer',
  'Calculator',
  'Question card',
]

function order(text: string, names: string[]): string[] {
  return names.filter((n) => text.includes(n)).sort((a, b) => text.indexOf(a) - text.indexOf(b))
}

describe('ToolHelp', () => {
  it('opens a card listing the sections in order on a desktop', async () => {
    stubDesktop(true)
    render(<ToolHelp />)
    expect(trigger()).toHaveAttribute('data-testid', 'tool-help')
    await userEvent.click(trigger())
    expect(order(card().textContent ?? '', SECTIONS)).toEqual(SECTIONS)
  })

  it('lists the Protractor and Dividers sections between Chart and Flight computer with their instructions', async () => {
    stubDesktop(true)
    render(<ToolHelp />)
    await userEvent.click(trigger())
    const text = card().textContent ?? ''
    expect(order(text, ['Chart', 'Protractor', 'Dividers', 'Flight computer'])).toEqual([
      'Chart',
      'Protractor',
      'Dividers',
      'Flight computer',
    ])
    expect(text).toContain('Drag its centre or frosted edge to put its centre on your start point.')
    expect(text).not.toContain('Drag its frosted edge to put')
    expect(text).not.toContain('Drag it to put its centre')
    expect(text).toContain('Drag the red N to turn it')
    expect(text).toContain('drag the red knob to turn them')
    expect(text).toContain(
      'With Draw on, dragging a tool moves the tool; dragging empty chart draws.',
    )
    expect(text).toContain('Drag the title bar to move.')
  })

  it('omits the Flight computer section below sm', async () => {
    stubDesktop(false)
    render(<ToolHelp />)
    await userEvent.click(trigger())
    expect(order(card().textContent ?? '', SECTIONS)).toEqual([
      'Windows',
      'Chart',
      'Protractor',
      'Dividers',
      'Calculator',
      'Question card',
    ])
  })

  it('closes when the ? button is pressed again', async () => {
    stubDesktop(true)
    render(<ToolHelp />)
    await userEvent.click(trigger())
    expect(card()).toBeInTheDocument()
    await userEvent.click(trigger())
    expect(screen.queryByTestId('tool-help-card')).toBeNull()
  })

  it('closes with its close button', async () => {
    stubDesktop(true)
    render(<ToolHelp />)
    await userEvent.click(trigger())
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('tool-help-card')).toBeNull()
  })

  it('closes on Escape', async () => {
    stubDesktop(true)
    render(<ToolHelp />)
    await userEvent.click(trigger())
    expect(card()).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByTestId('tool-help-card')).toBeNull()
  })

  it('closes on a click outside the card', async () => {
    stubDesktop(true)
    render(
      <>
        <ToolHelp />
        <button type="button">elsewhere</button>
      </>,
    )
    await userEvent.click(trigger())
    expect(card()).toBeInTheDocument()
    fireEvent.pointerDown(screen.getByRole('button', { name: 'elsewhere' }))
    fireEvent.click(screen.getByRole('button', { name: 'elsewhere' }))
    expect(screen.queryByTestId('tool-help-card')).toBeNull()
  })
})

describe('ToolHelp resize hint', () => {
  const sectionText = (heading: string) => {
    const t = card().textContent ?? ''
    const start = t.indexOf(heading)
    const next = SECTIONS.map((n) => t.indexOf(n, start + heading.length)).filter((i) => i > 0)
    return t.slice(start, Math.min(...next))
  }

  it('puts the resize hint under Flight computer and not under Windows', async () => {
    stubDesktop(true)
    render(<ToolHelp />)
    await userEvent.click(trigger())
    expect(sectionText('Windows')).not.toContain('resize')
    expect(sectionText('Flight computer')).toContain('Drag the corner to resize')
  })
})

describe('ToolHelp tablet wording', () => {
  const section = (text: string, name: string) => {
    const i = text.indexOf(name)
    const next = SECTIONS.map((n) => text.indexOf(n, i + name.length)).filter((j) => j > i)
    return text.slice(i, next.length ? Math.min(...next) : undefined)
  }

  it('tells a tablet user to turn Draw off to pan a chart', async () => {
    stubDesktop(true)
    render(<ToolHelp />)
    await userEvent.click(trigger())
    const chart = section(card().textContent ?? '', 'Chart')
    expect(chart).toContain('turn Draw off to pan')
    expect(chart).not.toContain('pinch and pan')
  })

  it('names the minus button on the question card', async () => {
    stubDesktop(true)
    render(<ToolHelp />)
    await userEvent.click(trigger())
    const qc = section(card().textContent ?? '', 'Question card')
    expect(qc).toContain('minus button')
    expect(qc).not.toContain('arrow')
  })
})
