import { describe, expect, it } from 'vitest'
import { START_INTERNAL_EXAM_ERROR_MESSAGES } from './_error-messages'

describe('START_INTERNAL_EXAM_ERROR_MESSAGES', () => {
  it('tells the student they are not enrolled in this course', () => {
    expect(START_INTERNAL_EXAM_ERROR_MESSAGES.not_enrolled).toBe(
      'You are not enrolled in this course.',
    )
  })

  it('tells the student the exam is not open', () => {
    expect(START_INTERNAL_EXAM_ERROR_MESSAGES.sitting_not_open).toBe(
      'This exam is not open. Your invigilator will tell you when to start.',
    )
  })

  it('tells the student they have already passed this exam', () => {
    expect(START_INTERNAL_EXAM_ERROR_MESSAGES.already_passed).toBe(
      'You have already passed this exam.',
    )
  })

  it('tells the student their invigilator has not admitted them yet', () => {
    expect(START_INTERNAL_EXAM_ERROR_MESSAGES.not_admitted).toBe(
      'Your invigilator has not admitted you yet.',
    )
  })

  it('tells the student to open the code from its own exam', () => {
    expect(START_INTERNAL_EXAM_ERROR_MESSAGES.invalid_declaration_version).toBe(
      'This code needs its own declaration. Reload the page, open the code from its exam in the list and try again.',
    )
  })

  it('tells the student to open the code from its exam and read the declaration', () => {
    expect(START_INTERNAL_EXAM_ERROR_MESSAGES.declaration_required).toBe(
      'This code needs its declaration. Open it from its exam in the list, read the declaration and try again.',
    )
  })
})
