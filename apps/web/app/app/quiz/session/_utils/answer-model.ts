import type { DraftAnswer } from '../../types'
import { type AnswerState, type OptionRef, sameDraft } from './answer-state'

export type Draft = Omit<DraftAnswer, 'responseTimeMs'>

/** One send of a question's answer that may still reach the server. */
export type Send = { draft: Draft; seq: number; pending: boolean; threw: boolean; pin: boolean }

/** The server's refusal of a send; `sameResult` is true when it depends only on that input. */
export type Refusal = { reason?: string; sameResult: boolean }

/** What a read of the stored answer found. */
export type ReadBack =
  { kind: 'draft'; optionId: string } | { kind: 'none' | 'other' | 'unreachable' }

/** What the client knows about one question's answer: the screen, the server's acknowledged answer and every send that may still land. */
export type QuestionModel = {
  /** The answer on screen. */
  screen?: DraftAnswer
  /** The last answer the server confirmed; seq 0 is the answer seeded on load. */
  acknowledged?: { draft: Draft; seq: number }
  /** The acknowledged answer with its response time, to put back on screen. */
  ackAnswer?: DraftAnswer
  /** Every send that may still land, in seq order, one record per seq. */
  sends: Send[]
  saved: boolean
  state?: AnswerState
  /** How an unknown state ends when its answers are settled. */
  resolvesAs?: 'refused' | 'continued'
  epoch: number
  /** A read-back or a pin is running; Change Answer is off. */
  resolving?: { pin?: Draft }
}

export type Event =
  | { type: 'seed' | 'record'; answer: DraftAnswer }
  | { type: 'startChange' | 'keepSaved' | 'unlock' }
  | { type: 'sent'; draft: Draft; seq: number; pin: boolean }
  | { type: 'thrown' | 'saved' | 'stale' | 'skipped' | 'failed'; seq: number }
  | { type: 'rejected'; seq: number; refusal: Refusal }
  | { type: 'readBack'; epoch: number; result: ReadBack }
  | { type: 'lock'; pin?: Draft }
  | { type: 'lockPin'; pin: Draft }

export type Effect = { readBack: true } | { pin: Draft } | { closeChange: true }

export type Inputs = { changing: boolean; ledgerOpen: boolean }

type Out = { model: QuestionModel; effects: Effect[] }
type UnknownState = Extract<AnswerState, { kind: 'unknown' }>

export function emptyModel(): QuestionModel {
  return { sends: [], saved: false, epoch: 0 }
}

function strip(answer: DraftAnswer): Draft {
  const { responseTimeMs: _time, ...draft } = answer
  return draft
}

const refOf = (draft?: Draft): OptionRef | undefined =>
  draft ? { id: draft.selectedOptionId } : undefined

function distinct(drafts: readonly Draft[]): Draft[] {
  const out: Draft[] = []
  for (const d of drafts) if (!out.some((o) => sameDraft(o, d))) out.push(d)
  return out
}

/** The acknowledged draft, then the distinct drafts of the sends in seq order. */
export function candidates(m: QuestionModel): Draft[] {
  const ack = m.acknowledged ? [m.acknowledged.draft] : []
  return distinct([...ack, ...m.sends.map((s) => s.draft)])
}

/** The sends whose draft is not the acknowledged draft. */
export function others(m: QuestionModel): Send[] {
  const ack = m.acknowledged?.draft
  return m.sends.filter((s) => !ack || !sameDraft(s.draft, ack))
}

/** True while a send of an answer other than the acknowledged one threw and was not ruled out. */
export function hasUncertain(m: QuestionModel): boolean {
  return others(m).some((s) => s.threw)
}

function vSeqsOf(m: QuestionModel, v: Draft): number[] {
  const seqs = m.sends.filter((s) => sameDraft(s.draft, v)).map((s) => s.seq)
  if (m.acknowledged && sameDraft(m.acknowledged.draft, v)) seqs.push(m.acknowledged.seq)
  return seqs
}

/** True when every send of V is newer than every send of another answer, so a later landing of the others is stale. */
export function sbHolds(m: QuestionModel, v: Draft): boolean {
  const vSeqs = vSeqsOf(m, v)
  if (vSeqs.length === 0) return false
  const otherSeqs = m.sends.filter((s) => !sameDraft(s.draft, v)).map((s) => s.seq)
  return otherSeqs.length === 0 || Math.min(...vSeqs) > Math.max(...otherSeqs)
}

/** The unknown state of the model: the acknowledged answer and the distinct answers of the other sends. */
export function unknownState(
  m: QuestionModel,
  extra: { reason?: string; notSent?: UnknownState['notSent'] },
): AnswerState {
  const state: UnknownState = {
    kind: 'unknown',
    acknowledged: refOf(m.acknowledged?.draft),
    uncertain: distinct(others(m).map((s) => s.draft)).map((d) => ({ id: d.selectedOptionId })),
  }
  if (extra.notSent) state.notSent = extra.notSent
  else if (extra.reason !== undefined) state.reason = extra.reason
  return state
}

function fullFor(m: QuestionModel, draft: Draft): DraftAnswer {
  return m.screen && sameDraft(m.screen, draft) ? m.screen : { ...draft, responseTimeMs: 0 }
}

/** A save is final when no send with a higher seq could still land. */
function settle(m: QuestionModel): QuestionModel {
  const ack = m.acknowledged
  if (!ack) return m
  const ackAnswer = m.ackAnswer ?? fullFor(m, ack.draft)
  const onScreen = m.screen !== undefined && sameDraft(m.screen, ack.draft)
  const oldId = ack.draft.selectedOptionId
  const st = m.state
  if (st?.kind === 'unknown') {
    let state: AnswerState | undefined
    if (st.notSent) {
      state = { kind: st.notSent.how, newId: st.notSent.id, oldId, reason: st.notSent.reason }
    } else if (!onScreen) {
      const kind = m.resolvesAs ?? 'refused'
      const reason = kind === 'refused' ? st.reason : undefined
      state = { kind, newId: m.screen?.selectedOptionId, oldId, reason }
    }
    return { ...m, screen: ackAnswer, saved: true, state, resolvesAs: undefined }
  }
  if (onScreen) return { ...m, saved: true, state: st?.kind === 'refused' ? undefined : st }
  const state: AnswerState = { kind: 'continued', newId: m.screen?.selectedOptionId, oldId }
  return { ...m, screen: ackAnswer, saved: true, state }
}

function applySaved(m: QuestionModel, draft: Draft, seq: number): QuestionModel {
  const sends = m.sends.filter((s) => s.seq > seq)
  const newer = !m.acknowledged || seq > m.acknowledged.seq
  const next: QuestionModel = {
    ...m,
    sends,
    acknowledged: newer ? { draft, seq } : m.acknowledged,
    ackAnswer: newer ? fullFor(m, draft) : m.ackAnswer,
  }
  return sends.length === 0 ? settle(next) : next
}

function onSaved(m: QuestionModel, seq: number): QuestionModel {
  const send = m.sends.find((s) => s.seq === seq)
  return send ? applySaved(m, send.draft, seq) : m
}

function onSent(m: QuestionModel, e: Extract<Event, { type: 'sent' }>): QuestionModel {
  if (m.sends.some((s) => s.seq === e.seq)) {
    return { ...m, sends: m.sends.map((s) => (s.seq === e.seq ? { ...s, pending: true } : s)) }
  }
  const send: Send = { draft: e.draft, seq: e.seq, pending: true, threw: false, pin: e.pin }
  return { ...m, sends: [...m.sends, send].sort((a, b) => a.seq - b.seq) }
}

function onThrown(m: QuestionModel, seq: number): QuestionModel {
  const send = m.sends.find((s) => s.seq === seq)
  if (!send) return m
  const sends = m.sends.map((s) => (s.seq === seq ? { ...s, threw: true } : s))
  const onScreen = m.screen !== undefined && sameDraft(send.draft, m.screen)
  return { ...m, sends, saved: onScreen ? false : m.saved }
}

type Ended = 'rejected' | 'skipped' | 'failed'

/** Rule out the send when it did not land and cannot; otherwise it stays, no longer pending. */
function ruleOut(m: QuestionModel, s: Send, refusal?: Refusal): QuestionModel {
  const gone = !s.threw || refusal?.sameResult === true
  const sends = gone
    ? m.sends.filter((x) => x.seq !== s.seq)
    : m.sends.map((x) => (x.seq === s.seq ? { ...x, pending: false } : x))
  return { ...m, sends }
}

/** The send that ended: its answer and, when it was refused, the refusal. */
type EndedSend = { draft: Draft; refusal?: Refusal }

function certainEnd(m: QuestionModel, kind: Ended, end: EndedSend): Out {
  const { draft: d, refusal } = end
  const ack = m.acknowledged?.draft
  const same = ack !== undefined && sameDraft(d, ack)
  const screen = m.ackAnswer
  const oldId = ack?.selectedOptionId
  if (kind === 'rejected') {
    const state: AnswerState | undefined = same
      ? undefined
      : { kind: 'refused', newId: d.selectedOptionId, oldId, reason: refusal?.reason }
    return {
      model: { ...m, screen, saved: ack !== undefined, state, resolvesAs: undefined },
      effects: [],
    }
  }
  const state: AnswerState | undefined = same
    ? undefined
    : { kind: 'continued', newId: d.selectedOptionId, oldId }
  return {
    model: { ...m, screen, state, resolvesAs: undefined },
    effects: ack ? [{ pin: ack }] : [],
  }
}

function unknownEnd(m: QuestionModel, kind: Ended, end: EndedSend): Out {
  const { draft: d, refusal } = end
  const top = m.sends[m.sends.length - 1]
  const reason = kind === 'rejected' ? refusal?.reason : undefined
  const how = kind === 'rejected' ? 'refused' : 'continued'
  const isCandidate = candidates(m).some((c) => sameDraft(c, d))
  const state = isCandidate
    ? unknownState(m, { reason })
    : unknownState(m, { notSent: { id: d.selectedOptionId, how, reason } })
  const next: QuestionModel = {
    ...m,
    screen: top ? fullFor(m, top.draft) : m.screen,
    saved: false,
    state,
    resolvesAs: how,
  }
  const ack = m.acknowledged?.draft
  if (kind === 'skipped' && ack) return { model: next, effects: [{ pin: ack }] }
  return { model: next, effects: [{ readBack: true }] }
}

function onEnded(m: QuestionModel, kind: Ended, ev: { seq: number; refusal?: Refusal }): Out {
  const { seq, refusal } = ev
  const s = m.sends.find((x) => x.seq === seq)
  if (!s) return { model: m, effects: [] }
  const after = ruleOut(m, s, refusal)
  if (s.pin || kind === 'failed') return { model: after, effects: [] }
  if (after.sends.some((x) => x.seq > seq && x.pending)) return { model: after, effects: [] }
  const end = { draft: s.draft, refusal }
  return others(after).length === 0 ? certainEnd(after, kind, end) : unknownEnd(after, kind, end)
}

function onReadBack(m: QuestionModel, e: Extract<Event, { type: 'readBack' }>, i: Inputs): Out {
  const none: Out = { model: m, effects: [] }
  const { result } = e
  const st = m.state
  if (
    e.epoch === m.epoch &&
    st?.kind === 'unknown' &&
    (m.resolvesAs === 'continued' || m.resolvesAs === 'refused') &&
    m.acknowledged === undefined &&
    result.kind === 'none' &&
    !m.sends.some((x) => x.pending)
  ) {
    const newId = st.notSent?.id ?? m.screen?.selectedOptionId
    const state: AnswerState =
      m.resolvesAs === 'refused'
        ? { kind: 'refused', newId, oldId: undefined, reason: st.notSent?.reason ?? st.reason }
        : { kind: 'continued', newId, oldId: undefined }
    const model = { ...m, sends: [], screen: undefined, saved: false, state, resolvesAs: undefined }
    return { model, effects: [] }
  }
  if (e.epoch !== m.epoch || st?.kind !== 'unknown' || result.kind !== 'draft') return none
  const v: Draft = { selectedOptionId: result.optionId }
  if (!candidates(m).some((c) => sameDraft(c, v))) return none
  if (sbHolds(m, v)) {
    return { model: applySaved(m, v, Math.max(...vSeqsOf(m, v))), effects: [] }
  }
  if (i.ledgerOpen || i.changing) return none
  return { model: m, effects: [{ pin: v }] }
}

function clearTransient(m: QuestionModel): QuestionModel {
  return m.state && m.state.kind !== 'unknown' ? { ...m, state: undefined } : m
}

function step(m: QuestionModel, e: Event, i: Inputs): Out {
  const only = (model: QuestionModel): Out => ({ model, effects: [] })
  switch (e.type) {
    case 'seed':
      return only({
        ...m,
        screen: e.answer,
        ackAnswer: e.answer,
        acknowledged: { draft: strip(e.answer), seq: 0 },
        saved: true,
      })
    case 'record':
      return only({ ...m, screen: e.answer, saved: false, state: undefined, resolvesAs: undefined })
    case 'startChange':
    case 'keepSaved':
      return only(clearTransient(m))
    case 'sent':
      return only(onSent(m, e))
    case 'thrown':
      return only(onThrown(m, e.seq))
    case 'saved':
      return only(onSaved(m, e.seq))
    case 'stale':
      return only({ ...m, sends: m.sends.filter((s) => s.seq > e.seq) })
    case 'rejected':
      return onEnded(m, 'rejected', e)
    case 'skipped':
      return onEnded(m, 'skipped', e)
    case 'failed':
      return onEnded(m, 'failed', e)
    case 'readBack':
      return onReadBack(m, e, i)
    case 'lock':
      return only(m.resolving ? m : { ...m, resolving: { pin: e.pin } })
    case 'lockPin':
      return only({ ...m, resolving: { pin: e.pin } })
    case 'unlock':
      return only({ ...m, resolving: undefined })
  }
}

const EPOCHLESS = new Set<Event['type']>(['lock', 'lockPin', 'unlock'])
const USER_ACTIONS = new Set<Event['type']>(['seed', 'record'])

function screenChanged(a?: DraftAnswer, b?: DraftAnswer): boolean {
  if (!a || !b) return a !== b
  return !sameDraft(a, b)
}

/**
 * The pure rules of one question's answer: what every event (a send starting, ending, a read of the
 * stored answer) does to the screen, the acknowledged answer, the sends that may still land and the
 * state. Effects are for the caller to run; the reducer does no I/O.
 */
export function reduce(model: QuestionModel, event: Event, inputs: Inputs): Out {
  const out = step(model, event, inputs)
  const bumps = !EPOCHLESS.has(event.type) && (event.type !== 'readBack' || out.model !== model)
  const next = bumps ? { ...out.model, epoch: model.epoch + 1 } : out.model
  const effects = [...out.effects]
  const closes =
    inputs.changing &&
    !USER_ACTIONS.has(event.type) &&
    screenChanged(model.screen, next.screen) &&
    !effects.some((x) => 'closeChange' in x)
  if (closes) effects.push({ closeChange: true })
  return { model: next, effects }
}
