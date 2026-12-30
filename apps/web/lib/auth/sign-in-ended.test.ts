import { describe, expect, it } from 'vitest'
import { redirectIfSignInEnded } from './sign-in-ended'

describe('redirectIfSignInEnded', () => {
  it('sends a person with an ended sign-in to the sign-out address', () => {
    const error = { code: 'sign_in_ended', message: 'not_authenticated' }

    expect(() => redirectIfSignInEnded(error)).toThrow(
      expect.objectContaining({ digest: expect.stringContaining(';/auth/signout;') }),
    )
  })

  it.each([
    ['a token with a bad signature', { code: 'PGRST301', message: 'bad signature' }],
    ['an expired token', { code: 'PGRST303', message: 'JWT expired' }],
    ['a database refusal', { code: '42501', message: 'permission denied' }],
    ['a sign-in error without the code', { message: 'not_authenticated' }],
    ['no error', null],
  ])('keeps the person on the page after %s', (_case, error) => {
    expect(() => redirectIfSignInEnded(error)).not.toThrow()
  })
})
