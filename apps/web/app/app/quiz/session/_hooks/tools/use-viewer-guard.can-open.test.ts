import { describe, expect, it } from 'vitest'
import { canOpenFigure } from './use-viewer-guard'

describe('canOpenFigure', () => {
  it('is true for a multiple-choice question with an image', () => {
    expect(canOpenFigure({ question_image_url: 'x', question_type: 'multiple_choice' })).toBe(true)
  })
  it('is false for a question without an image', () => {
    expect(canOpenFigure({ question_image_url: null, question_type: 'multiple_choice' })).toBe(
      false,
    )
  })
  it('is false for a diagram_label question with an image', () => {
    expect(canOpenFigure({ question_image_url: 'x', question_type: 'diagram_label' })).toBe(false)
  })
  it('is false for a dialog_fill question with an image', () => {
    expect(canOpenFigure({ question_image_url: 'x', question_type: 'dialog_fill' })).toBe(false)
  })
  it('is false when there is no question', () => {
    expect(canOpenFigure(undefined)).toBe(false)
  })
})
