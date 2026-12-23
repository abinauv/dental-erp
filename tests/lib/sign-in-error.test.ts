import { describe, it, expect } from 'vitest'
import { signInFailure, ACCOUNT_INACTIVE } from '@/lib/sign-in-error'
import { extraTrustedOrigins } from '@/lib/trusted-origins'

describe('signInFailure', () => {
  it.each([
    [{ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' }, 'invalidCredentials'],
    [{ status: 400, code: 'INVALID_EMAIL' }, 'invalidCredentials'],
    [{ status: 401, code: ACCOUNT_INACTIVE }, 'inactive'],
    [{ status: 429 }, 'tooMany'],
    [{ status: 403, code: 'INVALID_ORIGIN' }, 'wrongAddress'],
    [{ status: 403, code: 'MISSING_OR_NULL_ORIGIN' }, 'wrongAddress'],
    [{ status: 403, code: 'CROSS_SITE_NAVIGATION_LOGIN_BLOCKED' }, 'wrongAddress'],
    [{ status: 403, code: 'SOMETHING_ELSE' }, 'unavailable'],
    [{ status: 404 }, 'unavailable'],
    [{ status: 500 }, 'unavailable'],
    [{ status: 0 }, 'unavailable'],
    [{}, 'unavailable'],
    [null, 'unavailable'],
  ])('%j → %s', (error, expected) => {
    expect(signInFailure(error)).toBe(expected)
  })
})

describe('extraTrustedOrigins', () => {
  it('accepts any localhost port in development (#131)', () => {
    expect(extraTrustedOrigins('development')).toEqual(['http://localhost:*'])
  })

  it('adds nothing in production or tests', () => {
    expect(extraTrustedOrigins('production')).toEqual([])
    expect(extraTrustedOrigins('test')).toEqual([])
    expect(extraTrustedOrigins(undefined)).toEqual([])
  })
})
