'use client'

import { ExamCountdownTimer } from '../../../../_components/exam-countdown-timer'

export type ViewerTimerProps = {
  timeLimitSeconds: number
  extraSeconds?: number
  startedAt: number | null
}

const noop = () => {}

/** The exam countdown inside the viewer. Expiry is handled by the header timer behind the modal. */
export function ViewerTimer(p: Readonly<ViewerTimerProps>) {
  return <ExamCountdownTimer {...p} onExpired={noop} className="text-caption" />
}
