import { describe, it, expect } from 'vitest'
import { localPath, signInFailure, ACCOUNT_INACTIVE } from '@/lib/sign-in-error'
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

describe('localPath', () => {
  it.each(['/', '/patients', '/patients/p1?tab=notes#top', '/reports?next=https://example.com'])(
    'follows a path on this site: %s',
    (path) => {
      expect(localPath(path)).toBe(path)
    }
  )

  it.each([
    'https://example.com',
    'https:example.com',
    '//example.com',
    '/\\example.com',
    '\\\\example.com',
    '/patients\\x',
    '/\t/example.com',
    '/\n/example.com',
    'javascript:void(0)',
    'patients',
    ' /patients',
    '',
    null,
    undefined,
  ])('goes to the dashboard instead of %j', (wanted) => {
    expect(localPath(wanted)).toBe('/dashboard')
  })

  it('goes to another page when one is given for that case', () => {
    expect(localPath('//example.com', '/portal')).toBe('/portal')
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
