import { describe, expect, it } from 'vitest'
import { moneyFrom } from '@/lib/money'
import { invoiceProblem } from '@/lib/invoice-input'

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

describe('invoiceProblem', () => {
  const item = { description: 'Filling', quantity: 1, unitPrice: 500 }

  it('accepts what the invoice form sends', () => {
    expect(
      invoiceProblem({
        items: [item, { ...item, unitPrice: 0 }],
        discountType: 'PERCENTAGE',
        discountValue: 100,
        cgstRate: 9,
        sgstRate: 9,
      })
    ).toBeNull()
    expect(invoiceProblem({ items: [{ ...item, unitPrice: '500.50' }] })).toBeNull()
    expect(invoiceProblem({})).toBeNull()
  })

  it.each([
    { ...item, description: ' ' },
    { ...item, quantity: 0 },
    { ...item, quantity: 1.5 },
    { ...item, quantity: '2' },
    { ...item, unitPrice: -1 },
    { ...item, unitPrice: 'x' },
    null,
  ])('refuses the item %j', (wrong) => {
    expect(invoiceProblem({ items: [item, wrong] })).toContain('Each item')
  })

  it.each([
    { discountValue: -400 },
    { discountType: 'PERCENTAGE', discountValue: 101 },
    { cgstRate: -1 },
    { sgstRate: 'x' },
  ])('refuses %j', (wrong) => {
    expect(invoiceProblem({ items: [item], ...wrong })).not.toBeNull()
  })
})
