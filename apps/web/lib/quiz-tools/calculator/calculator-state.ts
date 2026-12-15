import { type AngleMode, evaluateExpression, LIMIT, MAX_INPUT_LENGTH } from './evaluate'
import { formatDms, formatNumber } from './format'

export type CalculatorStatus = 'editing' | 'result' | 'error'
export type ResultFormat = 'decimal' | 'dms'
export type CalculatorState = {
  input: string
  result: string | null
  status: CalculatorStatus
  ans: number
  memory: number
  angle: AngleMode
  resultFormat: ResultFormat
  shift: boolean
  /** Text the last power key inserted; DEL removes it whole while it is fresh. */
  powerTail: string | null
}
export type CalculatorAction =
  | { type: 'shift' }
  | { type: 'insert'; text: string }
  | { type: 'power'; base: '10' | 'e' }
  | { type: 'delete' }
  | { type: 'clear' }
  | { type: 'equals' }
  | { type: 'toggleDms' }
  | { type: 'negate' }
  | { type: 'setAngle'; angle: AngleMode }
  | { type: 'memory'; op: 'M+' | 'M-' | 'MR' | 'MC' }

export const INITIAL_CALCULATOR_STATE: CalculatorState = {
  input: '',
  result: null,
  status: 'editing',
  ans: 0,
  memory: 0,
  angle: 'DEG',
  resultFormat: 'decimal',
  shift: false,
  powerTail: null,
}

const ANS_PREFIX_OPERATORS = ['+', '-', '−', '×', '÷', '*', '/', '^', '²', '⁻¹']
const LAST_TOKEN = /·(?:10|e)\^$|(?:a?(?:sin|cos|tan)|log|ln)\($|Ans$|⁻¹$|[\s\S]$/u
const OPERAND_OPENERS = ['-', '−', '+', '×', '*', '÷', '/', '^', '(', '√']
const NUMBER_END = /[\d.°'"]$/u
const DMS_MARKER = /[°'"]/u
const NON_DMS_OUTPUT = /sin|cos|tan|log|ln|√|÷|\/|²|\^|⁻¹/u

function render(ans: number, format: ResultFormat): string {
  return format === 'dms' ? formatDms(ans) : formatNumber(ans)
}

function formatFor(input: string): ResultFormat {
  return DMS_MARKER.test(input) && !NON_DMS_OUTPUT.test(input) ? 'dms' : 'decimal'
}

function failure(state: CalculatorState, error: 'syntax' | 'math'): CalculatorState {
  return { ...state, status: 'error', result: error === 'syntax' ? 'Syntax ERROR' : 'Math ERROR' }
}

function insert(state: CalculatorState, text: string): CalculatorState {
  const prefixed =
    state.status === 'result' && ANS_PREFIX_OPERATORS.some((op) => text.startsWith(op))
  const base = state.status === 'result' ? (prefixed ? 'Ans' : '') : state.input
  const input = base + text
  if (input.length > MAX_INPUT_LENGTH) return state
  return { ...state, input, status: 'editing', result: null }
}

/** 10ˣ / eˣ key: after a number or angle marker the power multiplies it, as on the Casio. */
function power(state: CalculatorState, base: '10' | 'e'): CalculatorState {
  const multiplies = state.status !== 'result' && NUMBER_END.test(state.input)
  const tail = `${multiplies ? '·' : ''}${base}^`
  const next = insert(state, tail)
  return next === state ? state : { ...next, powerTail: tail }
}

function deleteLast(state: CalculatorState): CalculatorState {
  const { powerTail } = state
  const input =
    powerTail && state.input.endsWith(powerTail)
      ? state.input.slice(0, -powerTail.length)
      : state.input.replace(LAST_TOKEN, '')
  return {
    ...state,
    input,
    status: 'editing',
    result: null,
  }
}

function equals(state: CalculatorState): CalculatorState {
  if (state.input === '' || state.status === 'result') return state
  const r = evaluateExpression(state.input, state)
  if (!r.ok) return failure(state, r.error)
  const resultFormat = formatFor(state.input)
  return {
    ...state,
    ans: r.value,
    resultFormat,
    result: render(r.value, resultFormat),
    status: 'result',
  }
}

function setAngle(state: CalculatorState, angle: AngleMode): CalculatorState {
  if (angle === state.angle) return state
  if (state.status === 'editing') return { ...state, angle }
  return { ...state, angle, input: '', result: null, status: 'result', resultFormat: 'decimal' }
}

function toggleDms(state: CalculatorState): CalculatorState {
  if (state.status === 'editing') {
    const r = equals(state)
    if (r.status !== 'result') return r
    const resultFormat = r.resultFormat === 'dms' ? 'decimal' : 'dms'
    return { ...r, resultFormat, result: render(r.ans, resultFormat) }
  }
  if (state.status !== 'result' || state.result === null) return state
  const resultFormat = state.resultFormat === 'dms' ? 'decimal' : 'dms'
  return { ...state, resultFormat, result: render(state.ans, resultFormat) }
}

function unwrapNegation(input: string): string | null {
  if (!input.startsWith('-(') || !input.endsWith(')')) return null
  let depth = 0
  for (let i = 1; i < input.length; i += 1) {
    if (input[i] === '(') depth += 1
    else if (input[i] === ')') depth -= 1
    if (depth === 0) return i === input.length - 1 ? input.slice(2, -1) : null
  }
  return null
}

function opensOperand(input: string): boolean {
  return input === '' || OPERAND_OPENERS.includes(input.slice(-1))
}

function negatedInput(input: string): string {
  if (input.endsWith('-') && opensOperand(input.slice(0, -1))) return input.slice(0, -1)
  if (opensOperand(input)) return `${input}-`
  return unwrapNegation(input) ?? `-(${input})`
}

function negate(state: CalculatorState): CalculatorState {
  if (state.status === 'result' && state.result !== null) {
    const ans = state.ans === 0 ? 0 : -state.ans
    return { ...state, ans, input: 'Ans', result: render(ans, state.resultFormat) }
  }
  const input = negatedInput(state.input)
  if (input.length > MAX_INPUT_LENGTH) return state
  return { ...state, input, status: 'editing', result: null }
}

function accumulate(state: CalculatorState, sign: 1 | -1): CalculatorState {
  if (state.input === '') return state
  const fromInput = state.status !== 'result'
  let value = state.ans
  if (fromInput) {
    const r = evaluateExpression(state.input, state)
    if (!r.ok) return failure(state, r.error)
    value = r.value
  }
  const memory = state.memory + sign * value
  if (!Number.isFinite(memory) || Math.abs(memory) >= LIMIT) return failure(state, 'math')
  const resultFormat = fromInput ? formatFor(state.input) : state.resultFormat
  return {
    ...state,
    memory,
    ans: value,
    resultFormat,
    result: render(value, resultFormat),
    status: 'result',
  }
}

function memory(state: CalculatorState, op: 'M+' | 'M-' | 'MR' | 'MC'): CalculatorState {
  if (op === 'MC') return { ...state, memory: 0 }
  if (op === 'MR') return insert(state, 'M')
  return accumulate(state, op === 'M+' ? 1 : -1)
}

function applyAction(state: CalculatorState, action: CalculatorAction): CalculatorState {
  switch (action.type) {
    case 'insert':
      return insert(state, action.text)
    case 'power':
      return power(state, action.base)
    case 'delete':
      return deleteLast(state)
    case 'clear':
      return { ...state, input: '', result: null, status: 'editing' }
    case 'equals':
      return equals(state)
    case 'toggleDms':
      return toggleDms(state)
    case 'negate':
      return negate(state)
    case 'setAngle':
      return setAngle(state, action.angle)
    case 'memory':
      return memory(state, action.op)
    case 'shift':
      return { ...state, shift: !state.shift }
  }
}

/** SHIFT applies to the next key only: any other action ends it. */
export function calculatorReducer(
  state: CalculatorState,
  action: CalculatorAction,
): CalculatorState {
  const next = applyAction(state, action)
  const clearShift = state.shift && action.type !== 'shift'
  const clearTail =
    next.powerTail !== null &&
    action.type !== 'power' &&
    action.type !== 'shift' &&
    action.type !== 'setAngle' &&
    action.type !== 'toggleDms'
  if (!clearShift && !clearTail) return next
  return {
    ...next,
    ...(clearShift && { shift: false }),
    ...(clearTail && { powerTail: null }),
  }
}
