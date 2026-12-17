import { describe, expect, it } from 'vitest'
import { nextShownFilters } from './question-filters-shown'

const base = { subjectId: 's1', topicId: 't1', subtopicId: 'u1', page: 3 }

describe('nextShownFilters', () => {
  it('subject pick clears topic, subtopic and page', () => {
    expect(nextShownFilters(base, 'subjectId', 's2')).toEqual({ subjectId: 's2' })
  })
  it('topic pick keeps the subject and clears the subtopic', () => {
    expect(nextShownFilters(base, 'topicId', 't2')).toEqual({ subjectId: 's1', topicId: 't2' })
  })
  it('all clears the key', () => {
    expect(nextShownFilters(base, 'subtopicId', '__all__')).toEqual({
      subjectId: 's1',
      topicId: 't1',
    })
  })
  it('narrows status and parses hasCalculations', () => {
    expect(nextShownFilters({}, 'status', 'draft')).toEqual({ status: 'draft' })
    expect(nextShownFilters({}, 'status', 'bogus')).toEqual({})
    expect(nextShownFilters({}, 'hasCalculations', 'false')).toEqual({ hasCalculations: false })
  })
})
