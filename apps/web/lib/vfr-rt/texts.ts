import { VFR_RT_EXAM_PASS_MARK } from '@/lib/constants/exam-modes'
import { VFR_RT_TIME_LIMIT_SECONDS } from './parts-config'

const MINUTES = VFR_RT_TIME_LIMIT_SECONDS / 60

export const VFR_RT_TEXT = {
  noRowToTurnOff: 'There is no VFR RT exam to turn off. Turn on exam mode to save.',
  poolsUnreadable: 'Failed to check VFR RT question pools',
  partsInvalid: 'The VFR RT part settings saved for this school are not valid.',
  cannotTurnOn: 'Exam mode cannot be turned on. Fix the question pools below first.',
  timeLimit: `Time limit: ${MINUTES} minutes`,
  passMark: `Pass: ${VFR_RT_EXAM_PASS_MARK} % or more in each part.`,
  summary: `${MINUTES} min · ${VFR_RT_EXAM_PASS_MARK} % each part`,
} as const
