import { optionLetter } from '@/app/app/_components/answer-options'
import { type AnswerState, hadEarlierAnswer } from './answer-state'

type Ref = 'new' | 'old'

/** "Answer B" with a letter on screen, else "Your new answer" / "Your earlier answer". */
function ref(letter: string | undefined, which: Ref, capital: boolean): string {
  if (letter) return `${capital ? 'Answer' : 'answer'} ${letter}`
  const who = which === 'new' ? 'new' : 'earlier'
  return `${capital ? 'Your' : 'your'} ${who} answer`
}

/** ": reason" with a reason, else "." */
const lead = (reason?: string) => (reason ? `: ${reason}` : '.')

/** "X", "X or Y", "X, Y or Z". */
function orList(items: readonly string[]): string {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`
}

type Args = { nu?: string; old?: string; reason?: string; action: string }

/** Every text of the answer states in one place; a wording change is one edit here. */
export const ANSWER_STATE_TEXT = {
  refusedChange: (a: Args) =>
    `${ref(a.nu, 'new', true)} was not recorded${lead(a.reason)} ${ref(a.old, 'old', true)} still counts.`,
  refusedFirst: (a: Args) =>
    `${ref(a.nu, 'new', true)} was not recorded${lead(a.reason)} This question has no answer.`,
  continuedChange: (a: Args) =>
    `You continued without sending ${ref(a.nu, 'new', false)}. ${ref(a.old, 'old', true)} still counts.`,
  continuedFirst: (a: Args) =>
    `You continued without sending ${ref(a.nu, 'new', false)}. This question has no answer. Answer this question again.`,
  unknownChange: (a: Args) =>
    `We cannot tell if ${ref(a.old, 'old', false)} or ${ref(a.nu, 'new', false)} counts${lead(a.reason)} ${a.action}`,
  unknownFirst: (a: Args) =>
    `We cannot tell if ${ref(a.nu, 'new', false)} was recorded${lead(a.reason)} ${a.action}`,
  actionMock: 'Your result shows which answer counted.',
  actionInternal: 'Tell your invigilator now.',
  sending: (letter?: string) => (letter ? `Sending answer ${letter}…` : 'Sending your answer…'),
  submitRefusedChange: {
    one: 'your new answer was not recorded; your earlier answer still counts.',
    many: 'your new answers were not recorded; your earlier answers still count.',
  },
  submitRefusedFirst: { one: 'has no recorded answer.', many: 'have no recorded answer.' },
  submitUnknown: 'we cannot tell which answer counts.',
  gridRefused: ', answer not recorded',
  gridUnknown: ', answer state unknown',
  gridPick: ', pick not confirmed',
} as const

type Context = {
  options: readonly { id: string }[]
  /** An internal (invigilated) exam; every other mode shows the result sentence. */
  internalExam: boolean
}

type UnknownState = Extract<AnswerState, { kind: 'unknown' }>

/** The sentence naming the answers that may count, with the reason and the action. */
function unknownSentence(state: UnknownState, ctx: Context, a: Args): string {
  const T = ANSWER_STATE_TEXT
  const letters = state.uncertain.map((o) => optionLetter(ctx.options, o.id))
  const ack = state.acknowledged
  if (letters.length < 2) {
    const one = { ...a, nu: letters[0], old: optionLetter(ctx.options, ack?.id) }
    return ack ? T.unknownChange(one) : T.unknownFirst(one)
  }
  const all = ack ? [optionLetter(ctx.options, ack.id), ...letters] : letters
  if (all.some((l) => l === undefined)) {
    return ack
      ? `We cannot tell if ${ref(undefined, 'new', false)} or ${ref(undefined, 'old', false)} counts${lead(a.reason)} ${a.action}`
      : T.unknownFirst({ ...a, nu: undefined })
  }
  const names = orList(all.map((l) => `answer ${l}`))
  return ack
    ? `We cannot tell if ${names} counts${lead(a.reason)} ${a.action}`
    : `We cannot tell if ${names} was recorded${lead(a.reason)} ${a.action}`
}

/** The lead sentence for an answer that was refused or skipped and cannot count. */
function notSentLead(notSent: NonNullable<UnknownState['notSent']>, ctx: Context): string {
  const letter = optionLetter(ctx.options, notSent.id)
  if (notSent.how === 'continued')
    return `You continued without sending ${ref(letter, 'new', false)}.`
  return `${ref(letter, 'new', true)} was not recorded${lead(notSent.reason)}`
}

/** The notice under the options for a question in a state. */
export function answerStateText(state: AnswerState, ctx: Context): string {
  const action = ctx.internalExam ? ANSWER_STATE_TEXT.actionInternal : ANSWER_STATE_TEXT.actionMock
  const T = ANSWER_STATE_TEXT
  if (state.kind === 'unknown') {
    const a: Args = { reason: state.reason, action }
    const sentence = unknownSentence(state, ctx, a)
    return state.notSent ? `${notSentLead(state.notSent, ctx)} ${sentence}` : sentence
  }
  const a: Args = {
    nu: optionLetter(ctx.options, state.newId),
    old: optionLetter(ctx.options, state.oldId),
    reason: state.reason,
    action,
  }
  const change = hadEarlierAnswer(state)
  if (state.kind === 'refused') return change ? T.refusedChange(a) : T.refusedFirst(a)
  return change ? T.continuedChange(a) : T.continuedFirst(a)
}

/** "Sending answer B…", or without a letter when the question has none. */
export function sendingText(letter: string | undefined): string {
  return ANSWER_STATE_TEXT.sending(letter)
}

function joinNumbers(numbers: number[]): string {
  if (numbers.length < 2) return numbers.join('')
  return `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`
}

/** The finish dialog sentence for the questions in one group. */
export function submitStateSentence(
  group: 'refusedChange' | 'refusedFirst' | 'unknown',
  numbers: number[],
): string {
  const one = numbers.length === 1
  const who = one ? `Question ${numbers[0]}` : `Questions ${joinNumbers(numbers)}`
  const T = ANSWER_STATE_TEXT
  if (group === 'refusedChange') {
    return `${who}: ${one ? T.submitRefusedChange.one : T.submitRefusedChange.many}`
  }
  if (group === 'refusedFirst') {
    return `${who} ${one ? T.submitRefusedFirst.one : T.submitRefusedFirst.many}`
  }
  return `${who}: ${T.submitUnknown}`
}
