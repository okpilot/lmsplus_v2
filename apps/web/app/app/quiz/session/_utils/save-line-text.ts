import { type ConnectionStatus, isWaiting } from './connection-state'

type SaveLineInput = {
  status: ConnectionStatus
  isExam: boolean
  /** The exam time is over: the exam is submitted by itself. */
  timeOver: boolean
  /** Answers that are not on the server yet. */
  unsaved: number
  /** Numbers of the questions whose answer was refused, as the student sees them. */
  refusedNumbers: number[]
  hasAnswers: boolean
}

const KEEP_OPEN = 'Keep this page open.'

const WAITING = {
  offline: {
    start: 'No internet.',
    timeOver: 'The exam is submitted when the connection is back.',
    unavailable: 'Not available: no connection.',
  },
  slow: {
    start: 'Saving takes longer than usual.',
    timeOver: 'The exam is submitted after that.',
    unavailable: 'Not available: saving is not finished.',
  },
}

function unsavedText(status: 'offline' | 'slow', { unsaved, isExam }: SaveLineInput): string[] {
  if (unsaved === 0) return []
  const one = unsaved === 1
  const count = one ? '1 answer is not saved yet.' : `${unsaved} answers are not saved yet.`
  if (!isExam) return [count]
  const saved = one ? 'it is saved' : 'they are saved'
  const condition = status === 'offline' ? 'the connection is back' : saved
  return [count, `${one ? 'It counts' : 'They count'} only if ${condition} before the time ends.`]
}

function refusedText(numbers: number[]): string {
  if (numbers.length === 1) return `Question ${numbers[0]} was not saved. Open it to see why.`
  const list = `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`
  return `Questions ${list} were not saved. Open them to see why.`
}

/** The text of the save line. A problem asks for the attention of the student. */
export function saveLineText(input: SaveLineInput): { problem: boolean; text: string } {
  const { status, timeOver, unsaved, refusedNumbers, hasAnswers } = input
  if (isWaiting(status)) {
    const { start, timeOver: submitted } = WAITING[status]
    const middle = timeOver ? [submitted] : ['You can continue.', ...unsavedText(status, input)]
    return { problem: true, text: [start, ...middle, KEEP_OPEN].join(' ') }
  }
  if (refusedNumbers.length > 0) return { problem: true, text: refusedText(refusedNumbers) }
  if (unsaved > 0) return { problem: false, text: 'Saving…' }
  return { problem: false, text: hasAnswers ? 'All answers saved' : '' }
}

/** Why Submit, Save for Later and Discard are not available, or null when they are. */
export function unavailableText(status: ConnectionStatus): string | null {
  return isWaiting(status) ? WAITING[status].unavailable : null
}
