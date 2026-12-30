import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ImportQuestion } from '@repo/db/import-schema'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkQuestionPictures, pictureType } from './check-question-pictures'

const LIMIT_BYTES = 2_097_152

let baseDir: string

beforeAll(() => {
  baseDir = mkdtempSync(join(tmpdir(), 'question-pictures-'))
  const files: [string, number][] = [
    ['chart.png', 8],
    ['photo.jpg', 8],
    ['photo.jpeg', 8],
    ['map.webp', 8],
    ['at-limit.png', LIMIT_BYTES],
    ['over-limit.png', LIMIT_BYTES + 1],
    ['diagram.svg', 8],
  ]
  for (const [name, size] of files) writeFileSync(join(baseDir, name), Buffer.alloc(size))
})

afterAll(() => {
  rmSync(baseDir, { recursive: true, force: true })
})

function question(
  questionNumber: string,
  questionPicture: string | null,
  explanationPicture: string | null = null,
): ImportQuestion {
  return {
    question_number: questionNumber,
    subject: '050',
    subject_name: 'Meteorology',
    topic: null,
    topic_name: null,
    subtopic: null,
    subtopic_name: null,
    lo_reference: null,
    question_text: 'What is QNH?',
    question_image_url: questionPicture,
    options: [
      { id: 'a', text: 'Option A' },
      { id: 'b', text: 'Option B' },
      { id: 'c', text: 'Option C' },
      { id: 'd', text: 'Option D' },
    ],
    correct_option_id: 'a',
    explanation_text: 'QNH is the altimeter subscale setting.',
    explanation_image_url: explanationPicture,
    difficulty: null,
  }
}

describe('checking the pictures of an import file', () => {
  it.each(['chart.png', 'photo.jpg', 'photo.jpeg', 'map.webp', 'at-limit.png'])(
    'accepts the picture %s',
    (file) => {
      expect(checkQuestionPictures([question('MET-001', file)], baseDir)).toEqual([])
    },
  )

  it.each([
    ['of a type the store refuses', 'diagram.svg'],
    ['that is missing', 'absent.png'],
    ['one byte above 2 MB', 'over-limit.png'],
  ])('reports a picture %s with its question number and file name', (_label, file) => {
    const problems = checkQuestionPictures([question('MET-001', file)], baseDir)

    expect(problems).toEqual([expect.stringContaining('MET-001')])
    expect(problems[0]).toContain(file)
  })

  it('reports a missing explanation picture beside a good question picture', () => {
    const problems = checkQuestionPictures(
      [question('MET-001', 'chart.png', 'absent.png')],
      baseDir,
    )

    expect(problems).toEqual([expect.stringContaining('MET-001')])
    expect(problems[0]).toContain('absent.png')
  })

  it('reports every picture that does not fit, over all questions', () => {
    const problems = checkQuestionPictures(
      [question('MET-001', 'diagram.svg', 'absent.png'), question('MET-002', 'over-limit.png')],
      baseDir,
    )

    expect(problems).toEqual([
      expect.stringContaining('diagram.svg'),
      expect.stringContaining('absent.png'),
      expect.stringContaining('over-limit.png'),
    ])
  })

  it('reports nothing for a question without a picture', () => {
    expect(checkQuestionPictures([question('MET-001', null)], baseDir)).toEqual([])
  })
})

describe('the content type of a picture', () => {
  it.each([
    ['chart.png', 'image/png'],
    ['photo.jpg', 'image/jpeg'],
    ['photo.jpeg', 'image/jpeg'],
    ['map.webp', 'image/webp'],
    ['diagram.svg', null],
  ])('of %s is %s', (file, type) => {
    expect(pictureType(file)).toBe(type)
  })
})
