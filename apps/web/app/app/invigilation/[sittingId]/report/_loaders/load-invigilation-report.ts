import { notFound, redirect } from 'next/navigation'
import { redirectOnPageOverflow, UUID_RE } from '@/app/app/quiz/report/_utils/report-view-logic'
import { PAGE_SIZE, type QuizReportQuestion } from '@/lib/queries/quiz-report'
import type { ReportExtensionsResult } from '@/lib/queries/report-extensions'
import { parsePageParam } from '@/lib/utils/parse-page-param'
import {
  getInvigilationReportExtensions,
  getInvigilationReportQuestions,
  getInvigilationReportSummary,
  type InvigilationReportSummary,
} from '../../../report-queries'

export type InvigilationReportData = {
  summary: InvigilationReportSummary
  questions: QuizReportQuestion[]
  totalCount: number
  page: number
  extensions: ReportExtensionsResult
}

/** Validates the URL, reads the summary, then the questions, and redirects or 404s on any invalid state. */
export async function loadInvigilationReport(opts: {
  sittingId: string
  sessionId?: string
  pageParam?: string
}): Promise<InvigilationReportData> {
  const { sittingId, sessionId, pageParam } = opts
  const rosterUrl = `/app/invigilation/${sittingId}`
  if (!sessionId || !UUID_RE.test(sessionId)) redirect(rosterUrl)

  const page = parsePageParam(pageParam)
  const summary = await getInvigilationReportSummary(sessionId)
  if (!summary) redirect(rosterUrl)
  if (summary.sittingId !== sittingId || summary.mode !== 'internal_exam') notFound()
  const [result, extensions] = await Promise.all([
    getInvigilationReportQuestions({ sessionId, page }),
    getInvigilationReportExtensions(sessionId),
  ])
  if (!result.ok) redirect(rosterUrl)

  redirectOnPageOverflow({
    basePath: `/app/invigilation/${sittingId}/report`,
    sessionId,
    page,
    totalCount: result.totalCount,
    pageSize: PAGE_SIZE,
  })

  return { summary, questions: result.questions, totalCount: result.totalCount, page, extensions }
}
