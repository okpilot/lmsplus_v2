import { describe, expect, it } from 'vitest'
import {
  type CalculatorAction,
  type CalculatorState,
  calculatorReducer,
  INITIAL_CALCULATOR_STATE,
} from './calculator-state'

const INIT = INITIAL_CALCULATOR_STATE

function run(actions: CalculatorAction[], from: CalculatorState = INIT): CalculatorState {
  return actions.reduce(calculatorReducer, from)
}

function type(text: string, from: CalculatorState = INIT): CalculatorState {
  return calculatorReducer(from, { type: 'insert', text })
}

function typeThenEquals(text: string, from: CalculatorState = INIT): CalculatorState {
  return calculatorReducer(type(text, from), { type: 'equals' })
}

const withInput = (input: string, extra: Partial<CalculatorState> = {}): CalculatorState => ({
  ...INIT,
  input,
  ...extra,
})

describe('initial state', () => {
  it('starts empty in degrees with decimal format', () => {
    expect(INIT).toMatchObject({
      input: '',
      result: null,
      status: 'editing',
      ans: 0,
      memory: 0,
      angle: 'DEG',
      resultFormat: 'decimal',
      shift: false,
    })
  })
})

describe('insert and equals', () => {
  it('evaluates typed input into a result', () => {
    const s = run([
      { type: 'insert', text: '2' },
      { type: 'insert', text: '+' },
      { type: 'insert', text: '3' },
      { type: 'equals' },
    ])
    expect(s).toMatchObject({ input: '2+3', result: '5', status: 'result', ans: 5 })
  })

  it('starts from Ans when an operator follows a result', () => {
    const s = type('×', typeThenEquals('2+3'))
    expect(s).toMatchObject({ input: 'Ans×', status: 'editing', result: null })
  })

  it('replaces the input when a digit follows a result', () => {
    const s = type('7', typeThenEquals('2+3'))
    expect(s).toMatchObject({ input: '7', status: 'editing', result: null })
  })

  it('computes Ans times two from a previous result', () => {
    const s = run(
      [{ type: 'insert', text: '×' }, { type: 'insert', text: '2' }, { type: 'equals' }],
      typeThenEquals('5'),
    )
    expect(s).toMatchObject({ input: 'Ans×2', result: '10' })
  })

  it('returns the identical state when equals is pressed on a result', () => {
    const r = typeThenEquals('Ans+1', withInput('', { ans: 5 }))
    expect(r.result).toBe('6')
    expect(calculatorReducer(r, { type: 'equals' })).toBe(r)
  })

  it('returns the identical state when equals is pressed on empty input', () => {
    expect(calculatorReducer(INIT, { type: 'equals' })).toBe(INIT)
  })
})

describe('errors', () => {
  it('shows a math error and keeps input and ans', () => {
    const s = typeThenEquals('1÷0', withInput('', { ans: 9 }))
    expect(s).toMatchObject({ status: 'error', result: 'Math ERROR', input: '1÷0', ans: 9 })
  })

  it('shows a syntax error and keeps input', () => {
    const s = typeThenEquals('2+')
    expect(s).toMatchObject({ status: 'error', result: 'Syntax ERROR', input: '2+' })
  })

  it('continues editing after an error', () => {
    const s = type('3', typeThenEquals('2+'))
    expect(s).toMatchObject({ input: '2+3', status: 'editing', result: null })
  })
})

describe('256-character cap', () => {
  it('rejects an insert past the cap with the same state reference', () => {
    const s = withInput('1'.repeat(256))
    expect(type('1', s)).toBe(s)
  })

  it('accepts an insert that reaches exactly the cap', () => {
    const s = type('1', withInput('1'.repeat(255)))
    expect(s.input).toBe('1'.repeat(256))
  })

  it('rejects a multi-character insert whole when it would overflow', () => {
    const s = withInput('1'.repeat(253))
    expect(type('sin(', s)).toBe(s)
  })

  it('applies the cap to the Ans-prefixed input after a result', () => {
    const s = typeThenEquals('5')
    expect(type(`+${'1'.repeat(253)}`, s)).toBe(s)
  })
})

describe('delete and clear', () => {
  it.each([
    ['2+sin(', '2+'],
    ['Ans', ''],
    ['12', '1'],
    ['π', ''],
    ['asin(', ''],
    ['sin(30', 'sin(3'],
    ['2⁻¹', '2'],
    ['log(', ''],
    ['ln(', ''],
  ])('deleting from %s leaves %j', (input, expected) => {
    expect(calculatorReducer(withInput(input), { type: 'delete' }).input).toBe(expected)
  })

  it('leaves editing status and clears result when deleting from a result', () => {
    const s = calculatorReducer(typeThenEquals('2+3'), { type: 'delete' })
    expect(s).toMatchObject({ input: '2+', status: 'editing', result: null })
  })

  it('clear resets input and result but keeps ans, memory and angle', () => {
    const s = calculatorReducer(
      { ...typeThenEquals('2+3'), memory: 4, angle: 'RAD' },
      { type: 'clear' },
    )
    expect(s).toMatchObject({
      input: '',
      result: null,
      status: 'editing',
      ans: 5,
      memory: 4,
      angle: 'RAD',
    })
  })
})

describe('angle mode', () => {
  it('evaluates in radians after switching to RAD', () => {
    const s = typeThenEquals(
      'sin(π÷2)',
      calculatorReducer(INIT, { type: 'setAngle', angle: 'RAD' }),
    )
    expect(s.result).toBe('1')
  })

  it('evaluates in degrees after switching back to DEG', () => {
    const rad = calculatorReducer(INIT, { type: 'setAngle', angle: 'RAD' })
    const s = typeThenEquals('sin(90)', calculatorReducer(rad, { type: 'setAngle', angle: 'DEG' }))
    expect(s.result).toBe('1')
  })

  it('keeps typed input when the angle changes while editing', () => {
    const s = calculatorReducer(withInput('sin(30)'), { type: 'setAngle', angle: 'RAD' })
    expect(s).toMatchObject({ input: 'sin(30)', angle: 'RAD', status: 'editing', result: null })
  })

  describe('after a result or error', () => {
    const setRad = (s: CalculatorState) => calculatorReducer(s, { type: 'setAngle', angle: 'RAD' })

    it('clears the display and keeps Ans when the angle changes after a result', () => {
      const before = typeThenEquals('sin(30)')
      expect(before.result).toBe('0.5')
      const after = setRad(before)
      expect(after).toMatchObject({
        input: '',
        result: null,
        status: 'result',
        angle: 'RAD',
        resultFormat: 'decimal',
      })
      expect(after.ans).toBeCloseTo(0.5, 10)
    })

    it('starts a fresh number when a digit follows the angle change', () => {
      const s = type('7', setRad(typeThenEquals('sin(30)')))
      expect(s).toMatchObject({ input: '7', status: 'editing' })
    })

    it('chains Ans when an operator follows the angle change', () => {
      const s = run(
        [{ type: 'insert', text: '×' }, { type: 'insert', text: '2' }, { type: 'equals' }],
        setRad(typeThenEquals('2+3')),
      )
      expect(s).toMatchObject({ input: 'Ans×2' })
      expect(Number(s.result)).toBeCloseTo(10, 10)
    })

    it('does nothing on equals right after the angle change', () => {
      const s = setRad(typeThenEquals('2+3'))
      expect(calculatorReducer(s, { type: 'equals' })).toBe(s)
    })

    it('clears the display and keeps Ans when the angle changes after an error', () => {
      const before = typeThenEquals('1÷0', withInput('', { ans: 9 }))
      expect(before.status).toBe('error')
      const after = setRad(before)
      expect(after).toMatchObject({ input: '', result: null, status: 'result', ans: 9 })
    })

    it('leaves an empty editing input after DEL following the angle change', () => {
      const s = calculatorReducer(setRad(typeThenEquals('2+3')), { type: 'delete' })
      expect(s).toMatchObject({ input: '', status: 'editing' })
    })

    it('resets a DMS result format to decimal when the angle changes', () => {
      const before = typeThenEquals("30°15'")
      expect(before.resultFormat).toBe('dms')
      expect(setRad(before).resultFormat).toBe('decimal')
    })

    it('ignores the DMS toggle after the angle change', () => {
      const s = setRad(typeThenEquals("30°15'"))
      expect(calculatorReducer(s, { type: 'toggleDms' })).toBe(s)
    })
  })

  it('returns the same state when the angle is already the current one', () => {
    const s = typeThenEquals('2+3')
    expect(calculatorReducer(s, { type: 'setAngle', angle: 'DEG' })).toBe(s)
  })
})

describe('memory', () => {
  it('M+ adds the evaluated input and shows it as a result', () => {
    const s = calculatorReducer(type('5'), { type: 'memory', op: 'M+' })
    expect(s).toMatchObject({ memory: 5, result: '5', ans: 5, status: 'result' })
  })

  it('M- subtracts after clearing', () => {
    const afterAdd = calculatorReducer(type('5'), { type: 'memory', op: 'M+' })
    const s = run(
      [{ type: 'clear' }, { type: 'insert', text: '3' }, { type: 'memory', op: 'M-' }],
      afterAdd,
    )
    expect(s.memory).toBe(2)
  })

  it('MR inserts M which evaluates to the stored value', () => {
    const s = calculatorReducer(withInput('', { memory: 2 }), { type: 'memory', op: 'MR' })
    expect(s.input).toBe('M')
    expect(calculatorReducer(s, { type: 'equals' }).result).toBe('2')
  })

  it('MC zeroes the memory', () => {
    expect(
      calculatorReducer(withInput('', { memory: 7 }), { type: 'memory', op: 'MC' }).memory,
    ).toBe(0)
  })

  it('M+ on empty input returns the same state', () => {
    expect(calculatorReducer(INIT, { type: 'memory', op: 'M+' })).toBe(INIT)
  })

  it('M+ on a failing expression shows Math ERROR and keeps memory', () => {
    const s = calculatorReducer(withInput('1÷0', { memory: 3 }), { type: 'memory', op: 'M+' })
    expect(s).toMatchObject({ status: 'error', result: 'Math ERROR', memory: 3 })
  })

  it('M+ in result status adds ans without re-evaluating', () => {
    const s = calculatorReducer(
      { ...INIT, input: 'Ans+1', ans: 8, result: '8', status: 'result' },
      { type: 'memory', op: 'M+' },
    )
    expect(s.memory).toBe(8)
  })

  it('M+ reports Math ERROR when memory would reach 1e100', () => {
    const s = calculatorReducer(withInput('9×10^99', { memory: 9e99 }), {
      type: 'memory',
      op: 'M+',
    })
    expect(s).toMatchObject({ status: 'error', result: 'Math ERROR', memory: 9e99 })
  })
})

describe('degrees-minutes-seconds display', () => {
  it('shows degrees-minutes-seconds when the input has a marker and toggles', () => {
    const s = typeThenEquals("51°30'+0°45'")
    expect(s).toMatchObject({ result: `52°15'0"`, ans: 52.25, resultFormat: 'dms' })
    const dec = calculatorReducer(s, { type: 'toggleDms' })
    expect(dec).toMatchObject({ result: '52.25', resultFormat: 'decimal' })
    expect(calculatorReducer(dec, { type: 'toggleDms' }).result).toBe(`52°15'0"`)
  })

  it('shows decimal by default and converts on toggle', () => {
    const s = typeThenEquals('12.345')
    expect(s).toMatchObject({ result: '12.345', resultFormat: 'decimal' })
    expect(calculatorReducer(s, { type: 'toggleDms' }).result).toBe(`12°20'42"`)
  })

  it('toggles a seconds result back to decimal', () => {
    const s = typeThenEquals(`51°30'15"`)
    expect(s.result).toBe(`51°30'15"`)
    expect(calculatorReducer(s, { type: 'toggleDms' }).result).toBe('51.50416667')
  })

  it('keeps decimal output for sin of an angle with a degree mark', () => {
    expect(typeThenEquals('sin(30°)')).toMatchObject({ result: '0.5', resultFormat: 'decimal' })
  })

  it('keeps decimal output when the input divides degrees-minutes-seconds values', () => {
    expect(typeThenEquals(`51°30'÷0°15'`)).toMatchObject({ result: '206', resultFormat: 'decimal' })
  })

  it('shows the typed value in degrees-minutes-seconds when toggled while editing, then back to decimal', () => {
    const dms = calculatorReducer(withInput('12.5'), { type: 'toggleDms' })
    expect(dms).toMatchObject({
      status: 'result',
      ans: 12.5,
      result: `12°30'0"`,
      resultFormat: 'dms',
    })
    expect(calculatorReducer(dms, { type: 'toggleDms' }).result).toBe('12.5')
  })

  it('shows a marked expression in decimal when toggled while editing, the other format from what equals shows', () => {
    expect(calculatorReducer(withInput("51°30'+0°45'"), { type: 'toggleDms' })).toMatchObject({
      status: 'result',
      result: '52.25',
      resultFormat: 'decimal',
    })
  })

  it('converts a typed degrees-minutes angle to decimal when toggled while editing', () => {
    expect(calculatorReducer(withInput("51°30'"), { type: 'toggleDms' })).toMatchObject({
      status: 'result',
      ans: 51.5,
      result: '51.5',
      resultFormat: 'decimal',
    })
  })

  it('reports a syntax error when toggled while editing an incomplete expression', () => {
    expect(calculatorReducer(withInput('2+'), { type: 'toggleDms' })).toMatchObject({
      status: 'error',
      result: 'Syntax ERROR',
    })
  })

  it('returns the identical state when toggling an empty input while editing', () => {
    const s = withInput('')
    expect(calculatorReducer(s, { type: 'toggleDms' })).toBe(s)
  })

  it('returns the identical state when toggling in error status', () => {
    const s = typeThenEquals('1÷0')
    expect(calculatorReducer(s, { type: 'toggleDms' })).toBe(s)
  })

  it('recomputes the format from the input marker on the next equals', () => {
    const toggled = calculatorReducer(typeThenEquals("51°30'+0°45'"), { type: 'toggleDms' })
    const s = typeThenEquals(`+0°45'`, toggled)
    expect(s).toMatchObject({ input: `Ans+0°45'`, result: `53°0'0"`, resultFormat: 'dms' })
  })

  it('M+ from input with a marker uses degrees-minutes-seconds, then keeps the format', () => {
    const first = calculatorReducer(withInput("0°30'"), { type: 'memory', op: 'M+' })
    expect(first).toMatchObject({ memory: 0.5, result: `0°30'0"`, resultFormat: 'dms' })
    const second = calculatorReducer(first, { type: 'memory', op: 'M+' })
    expect(second).toMatchObject({ memory: 1, resultFormat: 'dms' })
  })
})

describe('reciprocal key', () => {
  it('prefixes Ans after a result and evaluates the reciprocal', () => {
    const s = type('⁻¹', typeThenEquals('5'))
    expect(s.input).toBe('Ans⁻¹')
    expect(calculatorReducer(s, { type: 'equals' }).result).toBe('0.2')
  })
})

describe('negate while editing', () => {
  it.each([
    ['', '-'],
    ['-', ''],
    ['5', '-(5)'],
    ['-(5)', '5'],
    ['2+3', '-(2+3)'],
    ['-(1)+(2)', '-(-(1)+(2))'],
  ])('negating %j gives %j', (input, expected) => {
    const s = calculatorReducer(withInput(input), { type: 'negate' })
    expect(s).toMatchObject({ input: expected, status: 'editing' })
  })

  it('evaluates a negated sum', () => {
    const s = calculatorReducer(withInput('2+3'), { type: 'negate' })
    expect(calculatorReducer(s, { type: 'equals' }).result).toBe('-5')
  })

  it('wraps the failing input after an error and returns to editing', () => {
    const s = calculatorReducer(typeThenEquals('1÷0', withInput('', { ans: 7 })), {
      type: 'negate',
    })
    expect(s).toMatchObject({ input: '-(1÷0)', status: 'editing', result: null, ans: 7 })
  })

  it('returns the same state when the wrapped input would exceed the cap', () => {
    const s = withInput('1'.repeat(255))
    expect(calculatorReducer(s, { type: 'negate' })).toBe(s)
  })
})

describe('negate on a result', () => {
  it('flips ans and shows Ans as input', () => {
    const s = calculatorReducer(typeThenEquals('2+3'), { type: 'negate' })
    expect(s).toMatchObject({ ans: -5, result: '-5', input: 'Ans', status: 'result' })
    expect(calculatorReducer(s, { type: 'negate' }).ans).toBe(5)
  })

  it('keeps degrees-minutes-seconds format', () => {
    const s = calculatorReducer(typeThenEquals("51°30'+0°45'"), { type: 'negate' })
    expect(s).toMatchObject({ result: `-52°15'0"`, resultFormat: 'dms' })
  })

  it('negating a zero result keeps ans at positive zero', () => {
    const s = calculatorReducer(typeThenEquals('0'), { type: 'negate' })
    expect(s.ans).toBe(0)
  })
})

describe('negate after an operator or opening bracket', () => {
  const press = (input: string) => calculatorReducer(withInput(input), { type: 'negate' })

  it('evaluates 5×, ±, 3 to -15', () => {
    const s = run([
      { type: 'insert', text: '5×' },
      { type: 'negate' },
      { type: 'insert', text: '3' },
      { type: 'equals' },
    ])
    expect(s.result).toBe('-15')
  })

  it('restores 5× when ± is pressed twice after it', () => {
    expect(
      run([{ type: 'insert', text: '5×' }, { type: 'negate' }, { type: 'negate' }]).input,
    ).toBe('5×')
  })

  it('evaluates (, ±, 2, ) to -2', () => {
    const s = run([
      { type: 'insert', text: '(' },
      { type: 'negate' },
      { type: 'insert', text: '2)' },
      { type: 'equals' },
    ])
    expect(s.result).toBe('-2')
  })

  it('evaluates ±, 4 from empty input to -4', () => {
    const s = run([{ type: 'negate' }, { type: 'insert', text: '4' }, { type: 'equals' }])
    expect(s.result).toBe('-4')
  })

  it.each([
    ['5+', '5+-'],
    ['5÷', '5÷-'],
    ['2^', '2^-'],
    ['√', '√-'],
    ['5-', '5--'],
  ])('appends a minus after %j giving %j', (input, expected) => {
    expect(press(input).input).toBe(expected)
  })

  it('removes the appended minus after a minus operator on the second press', () => {
    expect(press('5--').input).toBe('5-')
  })
})

describe('minus after a result', () => {
  it('prefixes Ans when the unicode minus follows a result', () => {
    expect(type('−', typeThenEquals('2+3'))).toMatchObject({ input: 'Ans−', status: 'editing' })
  })
})

describe('degrees-minutes-seconds power', () => {
  it('shows a decimal result for 2°^2', () => {
    expect(typeThenEquals('2°^2')).toMatchObject({ result: '4', resultFormat: 'decimal' })
  })
})

describe('degrees-minutes-seconds division and square output format', () => {
  it.each([
    ['30°/2', '15'],
    ['30°²', '900'],
    ['30°÷2', '15'],
  ])('shows %s as the decimal %s', (input, expected) => {
    expect(typeThenEquals(input)).toMatchObject({ result: expected, resultFormat: 'decimal' })
  })
})

describe('inverse trig results in degrees', () => {
  it('gives exactly 60 as ans for cos⁻¹ of 0.5', () => {
    expect(typeThenEquals('acos(0.5)').ans).toBe(60)
  })

  it('subtracts 30 from the asin(0.5) answer to exactly zero', () => {
    const s = typeThenEquals('Ans-30', typeThenEquals('asin(0.5)'))
    expect(s.result).toBe('0')
    expect(s.ans).toBe(0)
  })
})

describe('shift applies to the next key only', () => {
  const shifted = (): CalculatorState => calculatorReducer(INIT, { type: 'shift' })

  it('turns shift on with one press and off with a second press', () => {
    expect(shifted().shift).toBe(true)
    expect(calculatorReducer(shifted(), { type: 'shift' }).shift).toBe(false)
  })

  it('ends shift when equals is pressed on empty input', () => {
    expect(calculatorReducer(shifted(), { type: 'equals' }).shift).toBe(false)
  })

  it('returns a new state object with shift off when equals changes nothing', () => {
    const before = shifted()
    const after = calculatorReducer(before, { type: 'equals' })
    expect(after).not.toBe(before)
    expect(after).toEqual({ ...INIT, shift: false })
  })

  it('ends shift when a key is inserted', () => {
    const s = calculatorReducer(shifted(), { type: 'insert', text: '7' })
    expect(s.input).toBe('7')
    expect(s.shift).toBe(false)
  })

  it('ends shift when degrees-minutes-seconds is toggled while editing', () => {
    const s = calculatorReducer(calculatorReducer(withInput('5'), { type: 'shift' }), {
      type: 'toggleDms',
    })
    expect(s.shift).toBe(false)
  })

  it('ends shift when the angle is set to the current mode', () => {
    const s = calculatorReducer(shifted(), { type: 'setAngle', angle: INIT.angle })
    expect(s.angle).toBe('DEG')
    expect(s.shift).toBe(false)
  })
})

describe('power key after a number', () => {
  const power10: CalculatorAction = { type: 'power', base: '10' }
  const powerE: CalculatorAction = { type: 'power', base: 'e' }

  it('divides by the whole scientific number when 10ˣ follows a decimal after ÷', () => {
    const s = run([
      { type: 'insert', text: '1÷1.5' },
      power10,
      { type: 'insert', text: '-3' },
      { type: 'equals' },
    ])
    expect(s.result).toBe('666.6666667')
  })

  it('evaluates 2·e^1 typed after the eˣ key to 5.436563657', () => {
    const s = run([
      { type: 'insert', text: '2' },
      powerE,
      { type: 'insert', text: '1' },
      { type: 'equals' },
    ])
    expect(s.result).toBe('5.436563657')
  })

  it('multiplies 2 by 10 cubed when 10ˣ follows the digit 2', () => {
    const s = run([
      { type: 'insert', text: '2' },
      power10,
      { type: 'insert', text: '3' },
      { type: 'equals' },
    ])
    expect(s).toMatchObject({ input: '2·10^3', result: '2000' })
  })

  it('multiplies a decimal by a power of ten', () => {
    const s = run([
      { type: 'insert', text: '1.5' },
      power10,
      { type: 'insert', text: '2' },
      { type: 'equals' },
    ])
    expect(s.result).toBe('150')
  })

  it('inserts the multiplication sign after a decimal point', () => {
    expect(run([{ type: 'insert', text: '3.' }, power10]).input).toBe('3.·10^')
  })

  it.each(['30°', `30°15'`, `30°15'20"`])(
    'inserts the multiplication sign after the angle marker in %s',
    (text) => {
      expect(run([{ type: 'insert', text }, power10]).input).toBe(`${text}·10^`)
    },
  )

  it('inserts 10^ alone on empty input', () => {
    const s = run([power10, { type: 'insert', text: '3' }, { type: 'equals' }])
    expect(s).toMatchObject({ input: '10^3', result: '1000' })
  })

  it('inserts no multiplication sign after a closing bracket', () => {
    const s = run([
      { type: 'insert', text: '(2+1)' },
      power10,
      { type: 'insert', text: '2' },
      { type: 'equals' },
    ])
    expect(s).toMatchObject({ input: '(2+1)10^2', result: '300' })
  })

  it('inserts no multiplication sign after a superscript square', () => {
    expect(run([{ type: 'insert', text: '3²' }, power10]).input).toBe('3²10^')
  })

  it('inserts no multiplication sign after π', () => {
    expect(run([{ type: 'insert', text: 'π' }, power10]).input).toBe('π10^')
  })

  it('inserts e^ with the multiplication sign after a digit', () => {
    expect(run([{ type: 'insert', text: '2' }, powerE]).input).toBe('2·e^')
  })

  it('inserts e^ alone after an operator', () => {
    expect(run([{ type: 'insert', text: '2+' }, powerE]).input).toBe('2+e^')
  })

  it('starts a new 10^ after a result', () => {
    const s = run([{ type: 'insert', text: '2+3' }, { type: 'equals' }, power10])
    expect(s).toMatchObject({ input: '10^', status: 'editing' })
  })

  it('keeps typed digits and caret as one number', () => {
    const s = run(
      ['2', '1', '0', '^'].map((text) => ({ type: 'insert', text }) as CalculatorAction),
    )
    expect(s.input).toBe('210^')
  })

  it('removes the whole multiplication sign, 10 and caret with DEL right after the 10ˣ key', () => {
    const s = run([{ type: 'insert', text: '2' }, power10, { type: 'delete' }])
    expect(s.input).toBe('2')
  })

  it('removes the whole 10 and caret with DEL after the 10ˣ key on an empty input', () => {
    expect(run([power10, { type: 'delete' }]).input).toBe('')
  })

  it.each([
    ['eˣ', powerE],
    ['10ˣ', power10],
  ])(
    'clears the whole template with DEL after the %s key then a failed degrees toggle',
    (_n, key) => {
      const toggled = run([key, { type: 'toggleDms' }])
      expect(toggled.status).toBe('error')
      expect(run([key, { type: 'toggleDms' }, { type: 'delete' }]).input).toBe('')
    },
  )

  it('removes the whole multiplication sign and e caret with DEL right after the eˣ key', () => {
    const s = run([{ type: 'insert', text: '2' }, powerE, { type: 'delete' }])
    expect(s.input).toBe('2')
  })

  it('removes the whole template with DEL after SHIFT follows the 10ˣ key', () => {
    const s = run([{ type: 'insert', text: '2' }, power10, { type: 'shift' }, { type: 'delete' }])
    expect(s.input).toBe('2')
  })

  it('removes the digit, then the whole ·10^ piece, with DEL once a digit follows the 10ˣ key', () => {
    const s = run([{ type: 'insert', text: '2' }, power10, { type: 'insert', text: '3' }])
    const once = run([{ type: 'delete' }], s)
    expect(once.input).toBe('2·10^')
    expect(run([{ type: 'delete' }], once).input).toBe('2')
  })

  it('removes the digit, then the whole ·e^ piece, with DEL once a digit follows the eˣ key', () => {
    const s = run([
      { type: 'insert', text: '2' },
      { type: 'power', base: 'e' },
      { type: 'insert', text: '1' },
      { type: 'delete' },
      { type: 'delete' },
    ])
    expect(s.input).toBe('2')
  })

  it('gives 8÷25 when 5 follows two DELs after 8÷2, 10ˣ, 3', () => {
    const s = run([
      { type: 'insert', text: '8÷2' },
      { type: 'power', base: '10' },
      { type: 'insert', text: '3' },
      { type: 'delete' },
      { type: 'delete' },
      { type: 'insert', text: '5' },
    ])
    expect(s.input).toBe('8÷25')
  })

  it('keeps the power template fresh only until the next non-shift action', () => {
    const s = run([{ type: 'insert', text: '2' }, power10, { type: 'insert', text: '3' }])
    expect(s.powerTail).toBeNull()
  })

  it('records the inserted template after the 10ˣ key', () => {
    expect(run([{ type: 'insert', text: '2' }, power10]).powerTail).toBe('·10^')
  })

  it('starts with no fresh power template', () => {
    expect(INIT.powerTail).toBeNull()
  })

  it('clears the fresh power template on a no-op action, giving a new state', () => {
    const s = run([{ type: 'insert', text: '2' }, power10])
    const after = calculatorReducer(s, { type: 'memory', op: 'MC' })
    expect(after).not.toBe(s)
    expect(after).toMatchObject({ input: '2·10^', powerTail: null })
  })

  it('keeps the fresh power template on a same-angle setAngle', () => {
    const s = run([{ type: 'insert', text: '2' }, power10])
    expect(calculatorReducer(s, { type: 'setAngle', angle: s.angle }).powerTail).toBe('·10^')
  })

  it('keeps the same state when the power key is rejected by the length cap', () => {
    const s = withInput('1'.repeat(255))
    const after = calculatorReducer(s, power10)
    expect(after).toBe(s)
    expect(after.powerTail).toBeNull()
  })

  it('removes only the caret with DEL after typed digits and a caret', () => {
    const s = run(
      ['2', '1', '0', '^'].map((text) => ({ type: 'insert', text }) as CalculatorAction),
    )
    expect(run([{ type: 'delete' }], s).input).toBe('210')
  })

  it('removes only the caret with DEL after the constant e and a caret', () => {
    const s = run(['e', '^'].map((text) => ({ type: 'insert', text }) as CalculatorAction))
    expect(s.input).toBe('e^')
    expect(run([{ type: 'delete' }], s).input).toBe('e')
  })

  it('removes the whole e caret with DEL after the constant e then the e to the power key', () => {
    const s = run([{ type: 'insert', text: 'e' }, powerE])
    expect(s.input).toBe('ee^')
    expect(run([{ type: 'delete' }], s).input).toBe('e')
  })

  it('ends shift after the key', () => {
    const s = run([{ type: 'shift' }, power10])
    expect(s).toMatchObject({ input: '10^', shift: false })
  })

  it('removes the whole eˣ template with DEL after the angle unit changes', () => {
    const s = run([
      { type: 'insert', text: '5' },
      powerE,
      { type: 'setAngle', angle: 'RAD' },
      { type: 'delete' },
    ])
    expect(s.input).toBe('5')
  })

  it('removes the whole eˣ template with DEL after the DMS toggle', () => {
    const s = run([
      { type: 'insert', text: '5' },
      powerE,
      { type: 'toggleDms' },
      { type: 'delete' },
    ])
    expect(s.input).toBe('5')
  })
})

describe('negate after an angle switch cleared the result', () => {
  const afterAngleSwitch = (): CalculatorState =>
    run([
      ...[{ type: 'insert', text: '2+3' }, { type: 'equals' }].map((a) => a as CalculatorAction),
      { type: 'setAngle', angle: 'RAD' },
    ])

  it('starts a negative number on the blank display and keeps ans', () => {
    const s = calculatorReducer(afterAngleSwitch(), { type: 'negate' })
    expect(s).toMatchObject({ input: '-', status: 'editing', ans: 5 })
  })

  it('evaluates 7 after the sign to -7', () => {
    const s = run(
      [{ type: 'negate' }, { type: 'insert', text: '7' }, { type: 'equals' }],
      afterAngleSwitch(),
    )
    expect(s.result).toBe('-7')
  })

  it('still negates a live result into Ans', () => {
    const s = calculatorReducer(typeThenEquals('2+3'), { type: 'negate' })
    expect(s).toMatchObject({ input: 'Ans', result: '-5' })
  })

  it('starts a negative number after all-clear', () => {
    const s = run([{ type: 'clear' }, { type: 'negate' }])
    expect(s.input).toBe('-')
  })
})
