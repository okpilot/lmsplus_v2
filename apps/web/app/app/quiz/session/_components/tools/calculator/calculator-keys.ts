import type { CalculatorAction } from '@/lib/quiz-tools/calculator/calculator-state'

export type KeyCmd = CalculatorAction | { type: 'angle' }
export type KeyKind = 'digit' | 'operator' | 'function' | 'equals' | 'control' | 'toggle'
export type KeyDef = {
  id: string
  label: string
  /** Accessible name; the label when omitted. */
  aria: string
  kind: KeyKind
  cmd: KeyCmd
  /** Second function, printed above the key and used while SHIFT is on. */
  shift?: { label: string; aria: string; cmd: KeyCmd }
}
export type Cell = { id: string; span?: [cols: number, rows: number] }

const ins = (text: string): KeyCmd => ({ type: 'insert', text })
const mem = (op: 'M+' | 'M-' | 'MR' | 'MC'): KeyCmd => ({ type: 'memory', op })

type KeySpec = Omit<KeyDef, 'aria'> & { aria?: string }

function key(spec: KeySpec): KeyDef {
  return { ...spec, aria: spec.aria ?? spec.label }
}

type FnSpec = { id: string; label: string; text: string; aria: string; shift?: KeyDef['shift'] }

const fn = ({ text, ...rest }: FnSpec) => key({ ...rest, kind: 'function', cmd: ins(text) })

const digits = [...'0123456789'].map((d) => key({ id: d, label: d, kind: 'digit', cmd: ins(d) }))

const KEY_LIST: KeyDef[] = [
  ...digits,
  key({ id: '.', label: '.', kind: 'digit', cmd: ins('.'), aria: 'Decimal point' }),
  key({ id: '+', label: '+', kind: 'operator', cmd: ins('+') }),
  key({ id: '-', label: '−', kind: 'operator', cmd: ins('-'), aria: 'Minus' }),
  key({ id: '*', label: '×', kind: 'operator', cmd: ins('×'), aria: 'Times' }),
  key({ id: '/', label: '÷', kind: 'operator', cmd: ins('÷'), aria: 'Divide' }),
  key({ id: '(', label: '(', kind: 'operator', cmd: ins('('), aria: 'Open bracket' }),
  key({ id: ')', label: ')', kind: 'operator', cmd: ins(')'), aria: 'Close bracket' }),
  fn({ id: 'sq', label: 'x²', text: '²', aria: 'Square' }),
  fn({ id: 'pow', label: 'xʸ', text: '^', aria: 'Power' }),
  fn({ id: 'sqrt', label: '√', text: '√(', aria: 'Square root' }),
  fn({ id: 'inv', label: 'x⁻¹', text: '⁻¹', aria: 'Reciprocal' }),
  key({ id: 'neg', label: '±', kind: 'function', cmd: { type: 'negate' }, aria: 'Change sign' }),
  fn({
    id: 'sin',
    label: 'sin',
    text: 'sin(',
    aria: 'Sine',
    shift: { label: 'sin⁻¹', aria: 'Inverse sine', cmd: ins('asin(') },
  }),
  fn({
    id: 'cos',
    label: 'cos',
    text: 'cos(',
    aria: 'Cosine',
    shift: { label: 'cos⁻¹', aria: 'Inverse cosine', cmd: ins('acos(') },
  }),
  fn({
    id: 'tan',
    label: 'tan',
    text: 'tan(',
    aria: 'Tangent',
    shift: {
      label: 'tan⁻¹',
      aria: 'Inverse tangent',
      cmd: ins('atan('),
    },
  }),
  fn({
    id: 'log',
    label: 'log',
    text: 'log(',
    aria: 'Logarithm base 10',
    shift: {
      label: '10ˣ',
      aria: 'Ten to the power',
      cmd: { type: 'power', base: '10' },
    },
  }),
  fn({
    id: 'ln',
    label: 'ln',
    text: 'ln(',
    aria: 'Natural logarithm',
    shift: {
      label: 'eˣ',
      aria: 'e to the power',
      cmd: { type: 'power', base: 'e' },
    },
  }),
  fn({ id: 'pi', label: 'π', text: 'π', aria: 'Pi' }),
  fn({ id: 'e', label: 'e', text: 'e', aria: 'Euler number' }),
  fn({ id: 'deg', label: '°', text: '°', aria: 'Degrees' }),
  fn({ id: 'min', label: '′', text: "'", aria: 'Minutes' }),
  fn({ id: 'sec', label: '″', text: '"', aria: 'Seconds' }),
  key({
    id: 'dms',
    label: 'D⇄DMS',
    kind: 'toggle',
    cmd: { type: 'toggleDms' },
    aria: 'Toggle degrees-minutes-seconds',
  }),
  fn({ id: 'ans', label: 'Ans', text: 'Ans', aria: 'Previous answer' }),
  key({ id: 'm+', label: 'M+', kind: 'function', cmd: mem('M+'), aria: 'Memory plus' }),
  key({ id: 'm-', label: 'M−', kind: 'function', cmd: mem('M-'), aria: 'Memory minus' }),
  key({ id: 'mr', label: 'MR', kind: 'function', cmd: mem('MR'), aria: 'Memory recall' }),
  key({ id: 'mc', label: 'MC', kind: 'function', cmd: mem('MC'), aria: 'Memory clear' }),
  key({ id: 'angle', label: 'DEG', kind: 'toggle', cmd: { type: 'angle' }, aria: 'Angle unit' }),
  key({ id: 'shift', label: 'SHIFT', kind: 'toggle', cmd: { type: 'shift' } }),
  key({ id: 'del', label: 'DEL', kind: 'control', cmd: { type: 'delete' } }),
  key({ id: 'ac', label: 'AC', kind: 'control', cmd: { type: 'clear' } }),
  key({ id: '=', label: '=', kind: 'equals', cmd: { type: 'equals' } }),
]

export const KEYS: Record<string, KeyDef> = Object.fromEntries(KEY_LIST.map((k) => [k.id, k]))

const row = (...ids: string[]): Cell[] => ids.map((id) => ({ id }))

/** Classic Casio 5-column grid. */
export const CALCULATOR_LAYOUT: Cell[] = [
  ...row('shift', 'angle', 'dms', 'mc', 'mr'),
  ...row('sin', 'cos', 'tan', 'log', 'ln'),
  ...row('pi', 'e', 'deg', 'min', 'sec'),
  ...row('sq', 'pow', 'sqrt', 'inv', 'neg'),
  ...row('(', ')', 'ans', 'm+', 'm-'),
  ...row('7', '8', '9', 'del', 'ac'),
  ...row('4', '5', '6', '*', '/'),
  ...row('1', '2', '3', '+', '-'),
  { id: '0' },
  { id: '.' },
  { id: '=', span: [3, 1] },
]

const TYPED: Record<string, string> = {
  '+': '+',
  '-': '-',
  '*': '×',
  '/': '÷',
  '(': '(',
  ')': ')',
  '^': '^',
  '.': '.',
  ',': '.',
}

/** Maps a typed key to a calculator action; null when the key is not a calculator key. */
export function keyToAction(e: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}): CalculatorAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  if (/^\d$/u.test(e.key)) return { type: 'insert', text: e.key }
  const typed = TYPED[e.key]
  if (typed) return { type: 'insert', text: typed }
  if (e.key === 'Enter' || e.key === '=') return { type: 'equals' }
  if (e.key === 'Backspace') return { type: 'delete' }
  if (e.key === 'Delete') return { type: 'clear' }
  return null
}
