export const MAX_INPUT_LENGTH = 256

export type AngleMode = 'DEG' | 'RAD'
export type EvalContext = { angle: AngleMode; ans: number; memory: number }
export type EvalResult = { ok: true; value: number } | { ok: false; error: 'syntax' | 'math' }

type Token = { kind: 'num'; value: number } | { kind: 'sym'; sym: string }
type Parser = { tokens: Token[]; pos: number; ctx: EvalContext; math: boolean }

class SyntaxFail extends Error {}

export const LIMIT = 1e100
const FUNCTIONS = ['asin', 'acos', 'atan', 'sin', 'cos', 'tan', 'log', 'ln']
const SYMBOLS = [
  '⁻¹',
  '+',
  '-',
  '×',
  '·',
  '÷',
  '^',
  '²',
  '(',
  ')',
  '°',
  "'",
  '"',
  'π',
  'e',
  'Ans',
  'M',
  '√',
]
const ALIASES: Record<string, string> = { '*': '×', '/': '÷', '−': '-' }
const NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)/u
const DMS_UNITS = ['°', "'", '"']
const DMS_DIVISORS = [1, 60, 3600]

function matchSymbol(rest: string): string | undefined {
  const sym = [...FUNCTIONS, ...SYMBOLS].find((s) => rest.startsWith(s))
  return sym ?? ALIASES[rest.charAt(0)]
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = []
  let rest = input.trimStart()
  while (rest.length > 0) {
    const num = NUMBER.exec(rest)
    if (num) {
      tokens.push({ kind: 'num', value: Number(num[0]) })
      rest = rest.slice(num[0].length).trimStart()
      continue
    }
    const sym = matchSymbol(rest)
    if (!sym) throw new SyntaxFail()
    tokens.push({ kind: 'sym', sym: ALIASES[sym] ?? sym })
    rest = rest.slice(rest.startsWith(sym) ? sym.length : 1).trimStart()
  }
  return tokens
}

function peek(p: Parser): Token | undefined {
  return p.tokens[p.pos]
}

function peekSym(p: Parser): string | undefined {
  const t = peek(p)
  return t?.kind === 'sym' ? t.sym : undefined
}

function next(p: Parser): Token {
  const t = peek(p)
  if (!t) throw new SyntaxFail()
  p.pos += 1
  return t
}

function accept(p: Parser, sym: string): boolean {
  if (peekSym(p) !== sym) return false
  p.pos += 1
  return true
}

function expect(p: Parser, sym: string): void {
  if (!accept(p, sym)) throw new SyntaxFail()
}

function check(p: Parser, v: number): number {
  if (!Number.isFinite(v) || Math.abs(v) >= LIMIT) p.math = true
  return v
}

function fail(p: Parser): number {
  p.math = true
  return 0
}

function startsPrimary(t: Token | undefined): boolean {
  if (!t) return false
  if (t.kind === 'num') return true
  return ['π', 'e', 'Ans', 'M', '(', '√', ...FUNCTIONS].includes(t.sym)
}

function degToRad(deg: number): number {
  return ((((deg % 360) + 360) % 360) * Math.PI) / 180
}

function toRadians(p: Parser, x: number): number {
  return p.ctx.angle === 'DEG' ? degToRad(x) : x
}

function fromRadians(p: Parser, x: number): number {
  return p.ctx.angle === 'DEG' ? Number(((x * 180) / Math.PI).toPrecision(15)) : x
}

const AXIS_TOLERANCE = 1e-14

/** True when `q` is within tolerance of an integer. */
function nearInteger(q: number): boolean {
  return Math.abs(q - Math.round(q)) < AXIS_TOLERANCE
}

/** Zeroes a tiny result only when the angle is a non-zero multiple of π/2. */
function snap(v: number, rad: number): number {
  const q = rad / (Math.PI / 2)
  const onAxis = Math.round(q) !== 0 && nearInteger(q)
  return onAxis && Math.abs(v) < 1e-15 ? 0 : Number(v.toPrecision(15))
}

function isTangentPole(p: Parser, x: number): boolean {
  if (p.ctx.angle === 'DEG') return Number((((x % 180) + 180) % 180).toPrecision(14)) === 90
  return Math.abs(x) < RAD_POLE_TEST_LIMIT && nearInteger(x / Math.PI - 0.5)
}

function tangent(p: Parser, x: number): number {
  if (isTangentPole(p, x)) return fail(p)
  const rad = toRadians(p, x)
  return snap(Math.tan(rad), rad)
}

const DEG_INPUT_LIMIT = 9e9
const RAD_INPUT_LIMIT = 157079632.7
/** Beyond this the spacing of x/π makes the 1e-14 pole test meaningless. */
const RAD_POLE_TEST_LIMIT = 100

/** Trigonometric input range (Casio fx-991ES): DEG |x| < 9e9, RAD |x| < 157079632.7. */
function trigInRange(p: Parser, x: number): boolean {
  return Math.abs(x) < (p.ctx.angle === 'DEG' ? DEG_INPUT_LIMIT : RAD_INPUT_LIMIT)
}

function trigonometric(p: Parser, x: number, fn: (rad: number) => number): number {
  if (!trigInRange(p, x)) return fail(p)
  const rad = toRadians(p, x)
  return snap(fn(rad), rad)
}

function logarithm(p: Parser, x: number, fn: (v: number) => number): number {
  return x > 0 ? fn(x) : fail(p)
}

function inverse(p: Parser, x: number, fn: (v: number) => number): number {
  return Math.abs(x) > 1 ? fail(p) : fromRadians(p, fn(x))
}

function applyFunction(p: Parser, name: string, x: number): number {
  switch (name) {
    case 'sin':
      return trigonometric(p, x, Math.sin)
    case 'cos':
      return trigonometric(p, x, Math.cos)
    case 'tan':
      return trigInRange(p, x) ? tangent(p, x) : fail(p)
    case 'asin':
      return inverse(p, x, Math.asin)
    case 'acos':
      return inverse(p, x, Math.acos)
    case 'atan':
      return fromRadians(p, Math.atan(x))
    case 'log':
      return logarithm(p, x, Math.log10)
    default:
      return logarithm(p, x, Math.log)
  }
}

function parseDms(p: Parser, first: number): number {
  let total = 0
  let level = -1
  let current = first
  let pending = false
  for (;;) {
    const idx = DMS_UNITS.indexOf(peekSym(p) ?? '')
    if (idx < 0 || (pending ? idx !== level + 1 : idx <= level)) break
    next(p)
    total += current / (DMS_DIVISORS[idx] ?? 1)
    level = idx
    pending = false
    const t = peek(p)
    if (t?.kind !== 'num') break
    next(p)
    current = t.value
    pending = true
  }
  if (pending) throw new SyntaxFail()
  return level < 0 ? first : total
}

function parseCall(p: Parser, name: string): number {
  expect(p, '(')
  const arg = parseExpr(p)
  accept(p, ')')
  return applyFunction(p, name, arg)
}

function parseGroup(p: Parser): number {
  const v = parseExpr(p)
  accept(p, ')')
  return v
}

function parseSymbol(p: Parser, sym: string): number {
  switch (sym) {
    case 'π':
      return Math.PI
    case 'e':
      return Math.E
    case 'Ans':
      return p.ctx.ans
    case 'M':
      return p.ctx.memory
    case '(':
      return parseGroup(p)
    case '√': {
      const neg = accept(p, '-')
      const x = parsePrimary(p)
      const v = neg ? -x : x
      return v < 0 ? fail(p) : Math.sqrt(v)
    }
    default:
      if (FUNCTIONS.includes(sym)) return parseCall(p, sym)
      throw new SyntaxFail()
  }
}

function parsePrimary(p: Parser): number {
  const t = next(p)
  const v = t.kind === 'num' ? parseDms(p, t.value) : parseSymbol(p, t.sym)
  return check(p, v)
}

function parsePostfix(p: Parser): number {
  let v = parsePrimary(p)
  for (;;) {
    if (accept(p, '²')) v = check(p, v * v)
    else if (accept(p, '⁻¹')) v = v === 0 ? fail(p) : check(p, 1 / v)
    else return v
  }
}

function parsePower(p: Parser): number {
  const base = parsePostfix(p)
  if (!accept(p, '^')) return base
  const exponent = parseUnary(p)
  if (base === 0 && exponent === 0) return fail(p)
  return check(p, base ** exponent)
}

function parseUnary(p: Parser): number {
  if (accept(p, '-')) return -parseUnary(p)
  return parsePower(p)
}

function divide(p: Parser, a: number, b: number): number {
  return b === 0 ? fail(p) : check(p, a / b)
}

function startsGluedPower(p: Parser): boolean {
  const base = p.tokens[p.pos + 1]
  const isBase =
    (base?.kind === 'num' && base.value === 10) || (base?.kind === 'sym' && base.sym === 'e')
  const caret = p.tokens[p.pos + 2]
  return isBase && caret?.kind === 'sym' && caret.sym === '^'
}

function parseImplicit(p: Parser): number {
  let left = parseUnary(p)
  for (;;) {
    if (peekSym(p) === '·') {
      if (!startsGluedPower(p)) throw new SyntaxFail()
      p.pos += 1
      left = check(p, left * parseUnary(p))
      continue
    }
    const t = peek(p)
    if (!startsPrimary(t)) return left
    if (t?.kind === 'num' && p.tokens[p.pos - 1]?.kind === 'num') throw new SyntaxFail()
    left = check(p, left * parseUnary(p))
  }
}

function parseTerm(p: Parser): number {
  let left = parseImplicit(p)
  for (;;) {
    if (accept(p, '×')) left = check(p, left * parseImplicit(p))
    else if (accept(p, '÷')) left = divide(p, left, parseImplicit(p))
    else return left
  }
}

function parseExpr(p: Parser): number {
  let left = parseTerm(p)
  for (;;) {
    if (accept(p, '+')) left = check(p, left + parseTerm(p))
    else if (accept(p, '-')) left = check(p, left - parseTerm(p))
    else return left
  }
}

export function evaluateExpression(input: string, ctx: EvalContext): EvalResult {
  if (input.length > MAX_INPUT_LENGTH) return { ok: false, error: 'syntax' }
  try {
    const p: Parser = { tokens: tokenize(input), pos: 0, ctx, math: false }
    const value = parseExpr(p)
    if (p.pos < p.tokens.length) return { ok: false, error: 'syntax' }
    if (p.math || !Number.isFinite(value)) return { ok: false, error: 'math' }
    return { ok: true, value }
  } catch (error) {
    if (error instanceof SyntaxFail) return { ok: false, error: 'syntax' }
    return { ok: false, error: 'math' }
  }
}
