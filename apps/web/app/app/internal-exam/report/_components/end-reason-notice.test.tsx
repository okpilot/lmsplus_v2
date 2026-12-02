import { cleanup, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EndReasonNotice } from './end-reason-notice'

type S = Parameters<typeof EndReasonNotice>[0]['summary']
const summary = (over: Record<string, unknown>) => ({ ...over }) as unknown as S

describe('EndReasonNotice misconduct by administrator (AC 9)', () => {
  const view = () =>
    render(
      <EndReasonNotice
        summary={summary({
          endReason: 'misconduct',
          endReasonText: 'Phone out',
          endActor: 'admin',
        })}
      />,
    )

  it('shows the administrator title, copy and typed reason in a danger alert', () => {
    const { container } = view()
    expect(screen.getByText('Ended by administrator')).toBeInTheDocument()
    expect(
      screen.getByText(
        'This attempt was ended by an administrator for breaking the exam rules. It counts as an attempt and has no result.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Reason: Phone out')).toBeInTheDocument()
    expect(container.querySelector('[data-slot="alert"]')).toHaveAttribute('data-tone', 'danger')
  })

  it('never says Voided, Failed, invigilator or a score', () => {
    const { container } = view()
    const text = container.textContent ?? ''
    expect(text).toContain('Ended by administrator')
    expect(text).not.toMatch(/voided/i)
    expect(text).not.toMatch(/failed/i)
    expect(text).not.toMatch(/invigilator/i)
    expect(text).not.toMatch(/%/)
  })
})

describe('EndReasonNotice misconduct by invigilator (AC 9)', () => {
  const view = () =>
    render(
      <EndReasonNotice
        summary={summary({
          endReason: 'misconduct',
          endReasonText: 'Phone out',
          endActor: 'invigilator',
        })}
      />,
    )

  it('shows the invigilator title without any administrator wording', () => {
    const { container } = view()
    expect(screen.getByText('Ended by invigilator')).toBeInTheDocument()
    expect(container.textContent ?? '').not.toMatch(/administrator/i)
  })

  it('treats a null actor as the invigilator', () => {
    cleanup()
    render(
      <EndReasonNotice
        summary={summary({ endReason: 'misconduct', endReasonText: 'x', endActor: null })}
      />,
    )
    expect(screen.getByText('Ended by invigilator')).toBeInTheDocument()
  })

  it('shows the title, exact copy and typed reason in a danger alert', () => {
    const { container } = view()
    expect(screen.getByText('Ended by invigilator')).toBeInTheDocument()
    expect(
      screen.getByText(
        'This attempt was ended for breaking the exam rules. It counts as an attempt and has no result.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Reason: Phone out')).toBeInTheDocument()
    expect(container.querySelector('[data-slot="alert"]')).toHaveAttribute('data-tone', 'danger')
  })

  it('never says Voided, Failed, a score, or promises a new code', () => {
    const { container } = view()
    const text = container.textContent ?? ''
    expect(text).toContain('Ended by invigilator')
    expect(text).not.toMatch(/voided/i)
    expect(text).not.toMatch(/failed/i)
    expect(text).not.toMatch(/%/)
    expect(text).not.toMatch(/new code/i)
  })

  it('renders the reason as plain text', () => {
    const { container } = render(
      <EndReasonNotice summary={summary({ endReason: 'misconduct', endReasonText: '<b>x</b>' })} />,
    )
    expect(container.querySelector('b')).toBeNull()
    expect(screen.getByText('Reason: <b>x</b>')).toBeInTheDocument()
  })
})

describe('EndReasonNotice technical (AC 10)', () => {
  it.each(['admin', 'invigilator'])(
    'shows the same technical banner for an end by %s',
    (endActor) => {
      const { container } = render(
        <EndReasonNotice
          summary={summary({ endReason: 'technical', endReasonText: 'Power cut', endActor })}
        />,
      )
      expect(screen.getByText('Voided')).toBeInTheDocument()
      expect(container.textContent ?? '').not.toMatch(/Ended by/)
      expect(container.querySelector('[data-slot="alert"]')).toHaveAttribute('data-tone', 'caution')
    },
  )

  it('shows title Voided, exact copy and typed reason in a caution alert', () => {
    const { container } = render(
      <EndReasonNotice summary={summary({ endReason: 'technical', endReasonText: 'Power cut' })} />,
    )
    expect(screen.getByText('Voided')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Voided for a technical or medical reason. It does not count as an attempt. You can sit this exam in a later sitting.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Reason: Power cut')).toBeInTheDocument()
    expect(container.querySelector('[data-slot="alert"]')).toHaveAttribute('data-tone', 'caution')
  })
})
