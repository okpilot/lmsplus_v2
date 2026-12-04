import { describe, expect, it } from 'vitest'
import { codeValidityText } from './entry-text'
import { formatTitleDate } from './format-dates'

const EXP = '2026-12-01T18:00:00Z'

describe('codeValidityText (#1916 K3)', () => {
  it('says Valid until the formatted expiry for a live status without a shared expiry', () => {
    expect(codeValidityText({ status: 'ready', codeExpiresAt: EXP, voidReason: null }, false)).toBe(
      `Valid until ${formatTitleDate(EXP)}`,
    )
  })

  it('is empty for a live status when the sitting shares one expiry', () => {
    expect(codeValidityText({ status: 'ready', codeExpiresAt: EXP, voidReason: null }, true)).toBe(
      '',
    )
  })

  it('says Expired with the date for an expired code', () => {
    expect(
      codeValidityText({ status: 'expired', codeExpiresAt: EXP, voidReason: null }, false),
    ).toBe(`Expired ${formatTitleDate(EXP)}`)
  })

  it('names a reserved void reason for a voided code', () => {
    expect(
      codeValidityText(
        { status: 'voided', codeExpiresAt: EXP, voidReason: 'entry_removed' },
        false,
      ),
    ).toBe('Voided: exam removed')
  })

  it('is empty when there is no expiry', () => {
    expect(
      codeValidityText({ status: 'ready', codeExpiresAt: null, voidReason: null }, false),
    ).toBe('')
  })
})
