function stripTrailingZeros(text: string): string {
  if (!text.includes('.')) return text
  return text.replace(/0+$/u, '').replace(/\.$/u, '')
}

/** Rounds to 10 significant digits; scientific as m×10^n when the exponent is >= 10 or < -9. */
export function formatNumber(value: number): string {
  if (value === 0) return '0'
  if (!Number.isFinite(value)) return String(value)
  const [mantissa = '', exponentText = '0'] = value.toExponential(9).split('e')
  const exponent = Number(exponentText)
  if (exponent >= 10 || exponent < -9) return `${stripTrailingZeros(mantissa)}×10^${exponent}`
  return stripTrailingZeros(value.toFixed(9 - exponent))
}

/** Formats decimal degrees as D°M'S" with seconds rounded to hundredths. */
export function formatDms(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) >= 1e9) return formatNumber(value)
  const total = Math.round(Math.abs(value) * 360000)
  const sign = total > 0 && value < 0 ? '-' : ''
  const degrees = Math.floor(total / 360000)
  const minutes = Math.floor((total % 360000) / 6000)
  const seconds = stripTrailingZeros(((total % 6000) / 100).toFixed(2))
  return `${sign}${degrees}°${minutes}'${seconds}"`
}

/** True when a result is too wide for the title-size result line. */
export function isLongResult(text: string): boolean {
  return text.length > 12
}
