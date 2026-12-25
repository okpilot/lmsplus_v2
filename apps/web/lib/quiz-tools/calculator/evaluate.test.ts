// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { describe, expect, it } from 'vitest'
import { type EvalContext, evaluateExpression, LIMIT, MAX_INPUT_LENGTH } from './evaluate'

const DEG: EvalContext = { angle: 'DEG', ans: 0, memory: 0 }
const RAD: EvalContext = { angle: 'RAD', ans: 0, memory: 0 }

function value(input: string, ctx: EvalContext = DEG): number {
  const r = evaluateExpression(input, ctx)
  if (!r.ok) throw new Error(`expected ok for ${input}, got ${r.error}`)
  return r.value
}

describe('evaluateExpression precedence and operators', () => {
  it.each([
    ['2+3×4', 14],
    ['(2+3)×4', 20],
    ['10-4-3', 3],
    ['8÷4÷2', 1],
    ['2*3/4', 1.5],
    ['2^3^2', 512],
    ['-2^2', -4],
    ['2^-2', 0.25],
    ['2×-3', -6],
    ['5²', 25],
    ['-3²', -9],
    ['2^3²', 512],
    ['2−1', 1],
    ['2 + 3', 5],
  ])('evaluates %s to %d', (input, expected) => {
    expect(evaluateExpression(input, DEG)).toEqual({ ok: true, value: expected })
  })

  it('pins the sqrt and square postfix order', () => {
    expect(value('√9²')).toBeCloseTo(9, 8)
  })

  it('treats 2^3⁻¹ as the cube root of 2', () => {
    expect(value('2^3⁻¹')).toBeCloseTo(1.25992105, 8)
  })
})

describe('evaluateExpression implicit multiplication', () => {
  it.each([
    ['3(4)', 12],
    ['(1)(2)', 2],
    ['2(3)4', 24],
    ['2√9', 6],
  ])('multiplies %s implicitly to %d', (input, expected) => {
    expect(value(input)).toBeCloseTo(expected, 8)
  })

  it('multiplies a number by pi', () => {
    expect(value('2π')).toBeCloseTo(6.283185307, 8)
  })

  it('multiplies a number by a function', () => {
    expect(value('3sin(30)')).toBeCloseTo(1.5, 8)
  })

  it('binds implicit multiplication tighter than division', () => {
    expect(value('1÷2π')).toBeCloseTo(0.1591549431, 8)
  })

  it('keeps a leading minus outside an implicit product', () => {
    expect(value('-2π')).toBeCloseTo(-6.283185307, 8)
  })

  it('multiplies 2×3(4) to 24', () => {
    expect(value('2×3(4)')).toBeCloseTo(24, 8)
  })

  it('binds power tighter than implicit multiplication', () => {
    expect(value('2^2π')).toBeCloseTo(12.566370614, 8)
  })

  it('multiplies a number by memory', () => {
    expect(value('2M', { ...DEG, memory: 5 })).toBeCloseTo(10, 8)
  })
})

describe('evaluateExpression trig', () => {
  it.each([
    ['sin(30)', 0.5],
    ['tan(45)', 1],
    ['asin(1)', 90],
    ['acos(0)', 90],
    ['atan(1)', 45],
  ])('computes %s in degrees', (input, expected) => {
    expect(value(input)).toBeCloseTo(expected, 8)
  })

  it('snaps cos(90) to exactly zero in degrees', () => {
    expect(value('cos(90)')).toBe(0)
  })

  it('computes radian trig', () => {
    expect(value('sin(π÷2)', RAD)).toBeCloseTo(1, 8)
    expect(value('atan(1)', RAD)).toBeCloseTo(0.7853981634, 8)
    expect(value('cos(π)', RAD)).toBeCloseTo(-1, 8)
  })
})

describe('evaluateExpression functions and constants', () => {
  it.each([
    ['log(1000)', 3],
    ['ln(e)', 1],
    ['10^2', 100],
    ['e^1', Math.E],
    ['√16', 4],
    ['√(9)×2', 6],
    ['sin(30', 0.5],
    ['(2', 2],
    ['π', Math.PI],
    ['e', Math.E],
  ])('evaluates %s to %d', (input, expected) => {
    expect(value(input)).toBeCloseTo(expected, 8)
  })

  it('reads Ans and M', () => {
    expect(value('Ans×2', { ...DEG, ans: 4 })).toBe(8)
    expect(value('M+1', { ...DEG, memory: 5 })).toBe(6)
  })

  it('parses 1e5 as a product of constants, not scientific notation', () => {
    expect(value('1e5')).toBeCloseTo(1 * Math.E * 5, 8)
  })
})

describe('evaluateExpression math errors', () => {
  it.each([
    '1÷0',
    '0÷0',
    'ln(0)',
    'log(-1)',
    '√(-1)',
    'acos(2)',
    'asin(-1.5)',
    '0^0',
    '(-8)^(1÷3)',
    'tan(90)',
    'tan(-90)',
    'tan(270)',
    '10^99×10',
    'atan(1÷0)',
    '0⁻¹',
    '1÷0⁻¹',
  ])('reports a math error for %s', (input) => {
    expect(evaluateExpression(input, DEG)).toEqual({ ok: false, error: 'math' })
  })

  it('accepts the 1e99 boundary', () => {
    expect(evaluateExpression('10^99', DEG)).toEqual({ ok: true, value: 1e99 })
  })
})

describe('evaluateExpression syntax errors', () => {
  it.each([
    '',
    '2+',
    '×3',
    ')',
    '()',
    '2++3',
    'sin30',
    'abc',
    '2 3',
    '1.2.3',
    '.',
    '+3',
    '1÷0+',
    '⁻',
    '¹',
    '51°30"',
    '51°30',
    '51°2',
    "51'30°",
    '51°°',
    '°',
    '15"20',
    '51°30\'15"20',
    '1'.repeat(MAX_INPUT_LENGTH + 1),
    '('.repeat(MAX_INPUT_LENGTH + 1),
  ])('reports a syntax error for %j', (input) => {
    expect(evaluateExpression(input, DEG)).toEqual({ ok: false, error: 'syntax' })
  })

  it('accepts an input exactly at the length cap', () => {
    const r = evaluateExpression('1'.repeat(MAX_INPUT_LENGTH), DEG)
    expect(r.ok === false && r.error === 'syntax').toBe(false)
  })

  it('exports the cap as 256', () => {
    expect(MAX_INPUT_LENGTH).toBe(256)
  })
})

describe('evaluateExpression never throws or returns non-finite values', () => {
  const inputs = [
    '2+3×4',
    '1÷0',
    '0÷0',
    'ln(0)',
    '(-8)^(1÷3)',
    'tan(90)',
    '10^99×10',
    '10^400',
    '',
    ')',
    'abc',
    '1'.repeat(300),
    '('.repeat(300),
    '0⁻¹',
    '√(-1)',
  ]
  it.each(inputs)('returns a finite value or an error for %j', (input) => {
    const r = evaluateExpression(input, DEG)
    if (r.ok) {
      expect(Number.isFinite(r.value)).toBe(true)
    } else {
      expect(['syntax', 'math']).toContain(r.error)
    }
  })
})

describe('evaluateExpression degrees-minutes-seconds', () => {
  it.each([
    ['51°30\'15"', 51.5041666667],
    ["51°30'", 51.5],
    ['51°', 51],
    ["30'", 0.5],
    ['15"', 0.0041666667],
    ["0°90'", 1.5],
    ["-51°30'", -51.5],
    ["51°30'+0°45'", 52.25],
    ["2×51°30'", 103],
    ['sin(30°)', 0.5],
    ['51°(2)', 102],
  ])('reads %s as %d decimal degrees', (input, expected) => {
    expect(value(input)).toBeCloseTo(expected, 8)
  })

  it('reads degrees-minutes-seconds the same in radian mode', () => {
    expect(value("51°30'", RAD)).toBeCloseTo(51.5, 8)
  })
})

describe('evaluateExpression reciprocal', () => {
  it.each([
    ['5⁻¹', 0.2],
    ['(2+2)⁻¹', 0.25],
    ['4²⁻¹', 0.0625],
    ['-2⁻¹', -0.5],
  ])('computes %s as %d', (input, expected) => {
    expect(value(input)).toBeCloseTo(expected, 8)
  })
})

describe('evaluateExpression degree reduction', () => {
  it.each([
    ['cos(810)', 0],
    ['sin(1800)', 0],
    ['sin(390)', 0.5],
    ['sin(-330)', 0.5],
  ])('computes %s in degrees as %d', (input, expected) => {
    expect(value(input)).toBeCloseTo(expected, 12)
  })

  it.each(['cos(810)', 'sin(1800)'])('returns exactly zero for %s in degrees', (input) => {
    expect(value(input)).toBe(0)
  })

  it('reports a math error for tan(450) in degrees', () => {
    expect(evaluateExpression('tan(450)', DEG)).toEqual({ ok: false, error: 'math' })
  })

  it('computes sin of a degrees-minutes-seconds angle in radian mode as radians', () => {
    expect(value('sin(30°)', RAD)).toBeCloseTo(-0.9880316241, 8)
  })
})

describe('evaluateExpression square root of a negative operand', () => {
  it('reports a math error for √-4', () => {
    expect(evaluateExpression('√-4', DEG)).toEqual({ ok: false, error: 'math' })
  })

  it('computes √4 as 2', () => {
    expect(evaluateExpression('√4', DEG)).toEqual({ ok: true, value: 2 })
  })

  it('computes -√4 as -2', () => {
    expect(evaluateExpression('-√4', DEG)).toEqual({ ok: true, value: -2 })
  })
})

describe('evaluateExpression identity operands', () => {
  it('computes 1⁻¹ as 1', () => {
    expect(evaluateExpression('1⁻¹', DEG)).toEqual({ ok: true, value: 1 })
  })

  it('computes 7÷1 as 7', () => {
    expect(evaluateExpression('7÷1', DEG)).toEqual({ ok: true, value: 7 })
  })
})

describe('evaluateExpression scientific notation round trip', () => {
  it.each([
    ['1.5×10^12', 1.5e12],
    ['5×1.5×10^12', 7.5e12],
    ['-2.5×10^-12', -2.5e-12],
  ])('reads %s back as %d', (input, expected) => {
    expect(value(input)).toBeCloseTo(expected, 8)
  })
})

describe('evaluateExpression angle snapping in radians', () => {
  it.each([
    ['sin(π)', 0],
    ['cos(π÷2)', 0],
  ])('snaps %s to exactly %d', (input, expected) => {
    expect(evaluateExpression(input, RAD)).toEqual({ ok: true, value: expected })
  })

  it('keeps sin(1) unchanged in radians', () => {
    expect(value('sin(1)', RAD)).toBeCloseTo(0.8414709848, 9)
  })

  it('returns asin(1) as pi over two in radians', () => {
    expect(value('asin(1)', RAD)).toBeCloseTo(1.570796327, 8)
  })
})

describe('evaluateExpression inverse trig snapping in degrees', () => {
  it('returns exactly 30 for asin(0.5)', () => {
    expect(evaluateExpression('asin(0.5)', DEG)).toEqual({ ok: true, value: 30 })
  })

  it('returns exactly 60 for acos(0.5)', () => {
    expect(evaluateExpression('acos(0.5)', DEG)).toEqual({ ok: true, value: 60 })
  })
})

describe('evaluateExpression tangent poles and axis snapping (#2110)', () => {
  it('exports the overflow limit', () => {
    expect(LIMIT).toBe(1e100)
  })

  it('reports a math error for tan(90.0000000000001) in degrees', () => {
    expect(evaluateExpression('tan(90.0000000000001)', DEG)).toEqual({ ok: false, error: 'math' })
  })

  it('reports a math error for tan(π÷2) in radians', () => {
    expect(evaluateExpression('tan(π÷2)', RAD)).toEqual({ ok: false, error: 'math' })
  })

  it('keeps tan(1.5707963268) finite in radians', () => {
    expect(evaluateExpression('tan(1.5707963268)', RAD).ok).toBe(true)
  })

  it('keeps sin(1×10^-16) unchanged in radians', () => {
    expect(value('sin(1×10^-16)', RAD)).toBe(1e-16)
  })

  it.each([
    ['sin(180)', DEG],
    ['sin(π)', RAD],
    ['cos(90)', DEG],
    ['cos(π÷2)', RAD],
    ['tan(180)', DEG],
  ])('snaps %s to exactly zero on the axis', (input, ctx) => {
    expect(evaluateExpression(input, ctx)).toEqual({ ok: true, value: 0 })
  })

  it('does not snap sin(3.141592654) to zero in radians', () => {
    expect(value('sin(3.141592654)', RAD)).toBeCloseTo(-4.1e-10, 11)
  })

  it('does not snap sin(3.1415926536) to zero in radians', () => {
    expect(value('sin(3.1415926536)', RAD)).toBeCloseTo(-1.02e-11, 13)
  })
})

describe('evaluateExpression trigonometric input range', () => {
  it.each([['sin(157079633)'], ['cos(157079633)'], ['tan(157079633)']])(
    'reports a math error for %s in radians',
    (input) => {
      expect(evaluateExpression(input, RAD)).toEqual({ ok: false, error: 'math' })
    },
  )

  it.each([['sin(9×10^9)'], ['cos(9×10^9)'], ['tan(9×10^9)']])(
    'reports a math error for %s in degrees',
    (input) => {
      expect(evaluateExpression(input, DEG)).toEqual({ ok: false, error: 'math' })
    },
  )

  it.each([['1000000'], ['122925461']])(
    'computes tan(%s) in radians as Math.tan to 10 significant figures',
    (arg) => {
      const expected = Math.tan(Number(arg))
      const got = value(`tan(${arg})`, RAD)
      expect(Math.abs(got - expected) / Math.abs(expected)).toBeLessThan(1e-10)
    },
  )
})

describe('evaluateExpression glued power sign', () => {
  it('divides by the whole 1.5·10^-3 when the glue sign follows ÷', () => {
    const r = evaluateExpression('1÷1.5·10^-3', DEG)
    if (!r.ok) throw new Error(r.error)
    expect(r.value).toBeCloseTo(666.6666667, 6)
  })

  it('keeps typed × at the same level as ÷', () => {
    expect(evaluateExpression('8÷2×10^2', DEG)).toEqual({ ok: true, value: 400 })
  })

  it('binds · tighter than ÷', () => {
    const r = evaluateExpression('8÷2·10^2', DEG)
    if (!r.ok) throw new Error(r.error)
    expect(r.value).toBeCloseTo(0.04, 10)
  })

  it('leaves implicit multiplication after π unchanged', () => {
    const r = evaluateExpression('8÷π10^2', DEG)
    if (!r.ok) throw new Error(r.error)
    expect(r.value).toBeCloseTo(0.0254647909, 9)
  })

  it('reads 2·e^1 as 2 times e', () => {
    const r = evaluateExpression('2·e^1', DEG)
    if (!r.ok) throw new Error(r.error)
    expect(r.value).toBeCloseTo(5.436563657, 8)
  })

  it('rejects an input that starts with ·', () => {
    const r = evaluateExpression('·2', DEG)
    expect(r.ok).toBe(false)
  })

  it.each(['2·3', '8÷2·-3', '2·-10^2'])('rejects %s as a syntax error', (input) => {
    expect(evaluateExpression(input, DEG)).toEqual({ ok: false, error: 'syntax' })
  })

  it('still reads 1÷1.5·10^-3', () => {
    const r = evaluateExpression('1÷1.5·10^-3', DEG)
    if (!r.ok) throw new Error(r.error)
    expect(r.value).toBeCloseTo(666.666666667, 6)
  })
})
