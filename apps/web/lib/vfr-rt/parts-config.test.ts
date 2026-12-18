import { describe, expect, it } from 'vitest'
import { VFR_RT_EXAM_PASS_MARK } from '@/lib/constants/exam-modes'
import { resolveVfrRtParts, VFR_RT_SUBJECT_CODE, VFR_RT_TIME_LIMIT_SECONDS } from './parts-config'

describe('resolveVfrRtParts', () => {
  it('returns the default part sizes and topic codes for an empty parts_config', () => {
    expect(resolveVfrRtParts({})).toEqual({
      p1: { topicCode: 'P1_ACRONYMS', need: 8 },
      p2: { topicCode: 'P2_DIALOG', need: 9 },
      p3TopicCode: 'P3_MC',
    })
  })

  it('honours part 1, part 2 and part 3 overrides', () => {
    expect(
      resolveVfrRtParts({
        part1: { count: 20, topic_code: 'P1_X' },
        part2: { count: 12, topic_code: 'P2_X' },
        part3: { topic_code: 'P3_X' },
      }),
    ).toEqual({
      p1: { topicCode: 'P1_X', need: 20 },
      p2: { topicCode: 'P2_X', need: 12 },
      p3TopicCode: 'P3_X',
    })
  })

  it('accepts an integer string as a count', () => {
    expect(resolveVfrRtParts({ part1: { count: '11' } })).toEqual({
      p1: { topicCode: 'P1_ACRONYMS', need: 11 },
      p2: { topicCode: 'P2_DIALOG', need: 9 },
      p3TopicCode: 'P3_MC',
    })
  })

  it.each([
    ['zero', { part1: { count: 0 } }],
    ['a non-numeric string', { part1: { count: 'x' } }],
    ['a negative number', { part2: { count: -1 } }],
  ])('returns null when a count is %s', (_label, cfg) => {
    expect(resolveVfrRtParts(cfg)).toBeNull()
  })

  it.each([
    ['part 1', { part1: { topic_code: '' } }],
    ['part 2', { part2: { topic_code: '' } }],
    ['part 3', { part3: { topic_code: '' } }],
  ])('returns null when the %s topic code is empty', (_label, cfg) => {
    expect(resolveVfrRtParts(cfg)).toBeNull()
  })
})

describe('VFR RT constants', () => {
  it('fixes the subject code, time limit and per-part pass mark', () => {
    expect(VFR_RT_SUBJECT_CODE).toBe('RT')
    expect(VFR_RT_TIME_LIMIT_SECONDS).toBe(1800)
    expect(VFR_RT_EXAM_PASS_MARK).toBe(75)
  })
})
