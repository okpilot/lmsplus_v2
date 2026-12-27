import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { QuestionCard } from './question-card'

describe('QuestionCard', () => {
  it('renders question number and total', () => {
    render(
      <QuestionCard
        questionText="What is lift?"
        questionImageUrl={null}
        questionNumber={3}
        totalQuestions={10}
      />,
    )
    expect(screen.getByText('Question 3 of 10')).toBeInTheDocument()
  })

  it('renders the question text', () => {
    render(
      <QuestionCard
        questionText="What is lift?"
        questionImageUrl={null}
        questionNumber={1}
        totalQuestions={5}
      />,
    )
    expect(screen.getByText('What is lift?')).toBeInTheDocument()
  })

  it('renders an image when questionImageUrl is provided', () => {
    render(
      <QuestionCard
        questionText="Identify this instrument"
        questionImageUrl="https://example.com/img.png"
        questionNumber={1}
        totalQuestions={5}
      />,
    )
    // The image opens in a new tab (#863): it's wrapped in a link whose
    // aria-label is the accessible name; the img itself is presentational.
    const link = screen.getByRole('link', { name: 'Open image in new tab: Question illustration' })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.querySelector('img')).toHaveAttribute('src', 'https://example.com/img.png')
  })

  it('does not render an image when questionImageUrl is null', () => {
    render(
      <QuestionCard
        questionText="What is lift?"
        questionImageUrl={null}
        questionNumber={1}
        totalQuestions={5}
      />,
    )
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('displays DB question number when provided', () => {
    render(
      <QuestionCard
        questionText="What is lift?"
        questionImageUrl={null}
        questionNumber={1}
        totalQuestions={5}
        dbQuestionNumber="050-01-01-001"
      />,
    )
    expect(screen.getByText('No. 050-01-01-001')).toBeInTheDocument()
  })

  it('does not display DB question number when null', () => {
    render(
      <QuestionCard
        questionText="What is lift?"
        questionImageUrl={null}
        questionNumber={1}
        totalQuestions={5}
      />,
    )
    expect(screen.queryByText(/\d{3}-\d{2}-\d{2}-\d{3}/)).not.toBeInTheDocument()
  })
})

describe('QuestionCard figure viewer entry', () => {
  it('opens the figure viewer from a button around the image when onOpenFigure is set', async () => {
    const onOpenFigure = vi.fn()
    render(
      <QuestionCard
        questionText="Identify this instrument"
        questionImageUrl="https://example.com/img.png"
        onOpenFigure={onOpenFigure}
      />,
    )
    const button = screen.getByRole('button', { name: 'Open figure viewer' })
    expect(button.querySelector('img')).toHaveAttribute('src', 'https://example.com/img.png')
    expect(screen.queryByRole('link')).toBeNull()
    await userEvent.click(button)
    expect(onOpenFigure).toHaveBeenCalledWith(button)
  })

  it('keeps the open-in-new-tab link when onOpenFigure is absent', () => {
    render(
      <QuestionCard
        questionText="Identify this instrument"
        questionImageUrl="https://example.com/img.png"
      />,
    )
    expect(
      screen.getByRole('link', { name: 'Open image in new tab: Question illustration' }),
    ).toHaveAttribute('target', '_blank')
    expect(screen.queryByRole('button', { name: 'Open figure viewer' })).toBeNull()
  })
})

describe.each([
  ['with the figure viewer', vi.fn()],
  ['without the figure viewer', undefined],
])('QuestionCard with a figure that does not load, %s', (_label, onOpenFigure) => {
  const FIRST = 'https://example.com/first.png'
  const SECOND = 'https://example.com/second.png'
  const card = (url: string) => (
    <QuestionCard
      questionText="Label the diagram"
      questionImageUrl={url}
      questionNumber={1}
      totalQuestions={5}
      onOpenFigure={onOpenFigure}
    />
  )
  // The image is presentational inside its button or link, so it has no role of its own.
  const image = () => document.querySelector('img')
  const fail = () => fireEvent.error(image() as HTMLImageElement)

  it('says so and offers Load again, with no button or link around an empty figure', () => {
    render(card(FIRST))

    fail()

    expect(screen.getByRole('alert')).toHaveTextContent('The figure did not load.')
    expect(screen.getAllByRole('button').map((el) => el.textContent)).toEqual(['Load again'])
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(image()).not.toBeInTheDocument()
  })

  it.each([
    [
      'Load again is pressed',
      () => fireEvent.click(screen.getByRole('button', { name: 'Load again' })),
    ],
    ['the connection returns', () => act(() => void window.dispatchEvent(new Event('online')))],
  ])('loads the figure again when %s', (_how, retry) => {
    render(card(FIRST))
    fail()
    expect(screen.getByRole('alert')).toHaveTextContent('The figure did not load.')

    retry()

    expect(image()).toHaveAttribute('src', FIRST)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the figure of the next question', () => {
    const { rerender } = render(card(FIRST))
    fail()
    expect(screen.getByRole('alert')).toHaveTextContent('The figure did not load.')

    rerender(card(SECOND))

    expect(image()).toHaveAttribute('src', SECOND)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
