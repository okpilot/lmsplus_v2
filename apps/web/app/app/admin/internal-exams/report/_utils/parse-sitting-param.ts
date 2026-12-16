import { UUID_RE } from '@/app/app/quiz/report/_utils/report-view-logic'

export function parseSittingParam(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && UUID_RE.test(value) ? value : undefined
}
