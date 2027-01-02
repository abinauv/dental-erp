import { describe, expect, it } from 'vitest'
import { errorForUser, UserError } from '@/lib/user-error'

describe('errorForUser', () => {
  it('passes on a message written for the person', () => {
    expect(errorForUser(new UserError('Patient is on DND registry'), 'Failed')).toBe(
      'Patient is on DND registry'
    )
  })

  it.each([new Error('connect ECONNREFUSED 10.0.0.5:3306'), 'text', null, undefined])(
    'gives the route’s own message for anything else',
    (error) => {
      expect(errorForUser(error, 'Failed')).toBe('Failed')
    }
  )
})
