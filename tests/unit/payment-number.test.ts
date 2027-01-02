import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {}, default: {} }))
import { nextPaymentNo, retryTakenNumber } from '@/lib/payment-number'

const now = new Date()
const month = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`
const series = `PAY-${month}-`

/** A clinic's payments, compared as text as the database does. */
const clinic = (...numbers: string[]) => {
  const inSeries = ({ where }: any) => {
    expect(where.hospitalId).toBe('h1')
    return numbers
      .filter((no) => no.startsWith(where.paymentNo.startsWith))
      .map((paymentNo) => ({ paymentNo }))
  }
  return {
    payment: {
      findFirst: async (args: any) =>
        inSeries(args).sort((a, b) => (a.paymentNo < b.paymentNo ? 1 : -1))[0] ?? null,
      findMany: async (args: any) => inSeries(args),
    },
  } as any
}
const next = async (...numbers: string[]) => {
  const number = await nextPaymentNo(clinic(...numbers), 'h1')
  expect(numbers).not.toContain(number)
  return number.replace(series, '')
}

describe('nextPaymentNo', () => {
  it('starts at 0001 and goes on', async () => {
    expect(await next()).toBe('0001')
    expect(await next(`${series}0001`, `${series}0002`)).toBe('0003')
  })

  it('leaves the numbers of earlier versions alone, whatever the mix', async () => {
    const earlier = [
      'PAY00013', // an installment
      `PAY${month}0003`, // online
      'PAY-00021', // the assistant
      `PAY${now.getFullYear()}00044`, // an import
      'RCPT/7', // from a file
    ]
    expect(await next(...earlier)).toBe('0001')
    expect(await next(...earlier, `${series}0002`)).toBe('0003')
  })

  it('goes on past 9999, and around numbers of any length', async () => {
    expect(await next(`${series}9999`)).toBe('10000')
    expect(await next(`${series}9999`, `${series}10000`)).toBe('10001')
    expect(await next(`${series}5`, `${series}0012`)).toBe('0013')
    expect(await next(`${series}X1`, `${series}0003`)).toBe('0004')
  })
})

describe('retryTakenNumber', () => {
  const failing = (code: string) => Object.assign(new Error(code), { code })

  it('writes again with a new number when it was taken', async () => {
    const write = vi
      .fn()
      .mockRejectedValueOnce(failing('P2002'))
      .mockRejectedValueOnce(failing('P2034'))
    write.mockResolvedValueOnce('written')
    expect(await retryTakenNumber(write)).toBe('written')
    expect(write).toHaveBeenCalledTimes(3)
  })

  it('passes any other error on', async () => {
    const write = vi.fn().mockRejectedValue(failing('P1001'))
    await expect(retryTakenNumber(write)).rejects.toThrow('P1001')
    expect(write).toHaveBeenCalledTimes(1)
  })
})
