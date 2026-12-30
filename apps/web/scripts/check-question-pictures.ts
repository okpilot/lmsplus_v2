/**
 * The picture rules of the question import. The store `question-images` refuses
 * another type and a file above its size limit.
 */

import { statSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { ImportQuestion } from '@repo/db/import-schema'

const MAX_PICTURE_BYTES = 2 * 1024 * 1024

const PICTURE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

export function pictureType(filename: string): string | null {
  return PICTURE_TYPES[extname(filename).toLowerCase()] ?? null
}

function pictureProblem(filename: string, baseDir: string): string | null {
  if (!pictureType(filename)) return 'is not a PNG, JPEG or WebP file'
  const stats = statSync(join(baseDir, filename), { throwIfNoEntry: false })
  if (!stats) return 'is missing'
  return stats.size > MAX_PICTURE_BYTES ? 'is above 2 MB' : null
}

/** One text for each picture that the import cannot store. */
export function checkQuestionPictures(questions: ImportQuestion[], baseDir: string): string[] {
  return questions.flatMap((question) =>
    [question.question_image_url, question.explanation_image_url].flatMap((filename) => {
      if (!filename) return []
      const problem = pictureProblem(filename, baseDir)
      return problem ? [`Q${question.question_number}: ${filename} ${problem}`] : []
    }),
  )
}
