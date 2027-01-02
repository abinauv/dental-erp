import { describe, expect, it } from 'vitest'
import { moneyFrom } from '@/lib/money'

describe('moneyFrom', () => {
  it.each([
    [10, '10'],
    ['10', '10'],
    [' 10.50 ', '10.5'],
    [0.1 + 0.2, '0.3'],
    [99_999_999.99, '99999999.99'],
  ])('reads %j', (value, expected) => {
    expect(moneyFrom(value)?.toString()).toBe(expected)
  })

  it('adds up as money, also when it came as text', () => {
    expect(moneyFrom('100')!.plus(moneyFrom('10')!).toNumber()).toBe(110)
  })

  it.each([0, -5, '-5', 10.005, 0.001, '1e5', 'abc', '', null, undefined, true, [50], {}, NaN])(
    'refuses %j',
    (value) => {
      expect(moneyFrom(value)).toBeNull()
    }
  )
  it.each([Infinity, 1e9, '999999999'])('refuses more than a column holds: %j', (value) => {
    expect(moneyFrom(value)).toBeNull()
  })

  it('takes 0 where it is allowed', () => {
    expect(moneyFrom(0, { zero: true })?.toNumber()).toBe(0)
    expect(moneyFrom('0.00', { zero: true })?.toNumber()).toBe(0)
    expect(moneyFrom(-1, { zero: true })).toBeNull()
  })
})
