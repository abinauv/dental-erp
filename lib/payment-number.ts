import { prisma } from '@/lib/prisma'

type Payments = Pick<typeof prisma, 'payment'>

/**
 * The next payment number of a clinic: PAY-202701-0001, -0002, …
 *
 * Every way of recording a payment takes its number here, so that they share one
 * series. They used to count each in its own way, all from "the last payment",
 * and a number could be taken already. Numbers from then stay as they are: none
 * of them looks like the ones of this series, except those made at the desk,
 * which it continues.
 *
 * Numbers compare as text in the database, which is the same as by value only
 * while they have four digits. An imported payment can carry any number, and 9999
 * is followed by 10000, so when the last one isn't four digits the whole month is
 * read and compared by value.
 */
export async function nextPaymentNo(db: Payments, hospitalId: string): Promise<string> {
  const now = new Date()
  const series = `PAY-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-`
  const where = { hospitalId, paymentNo: { startsWith: series } }
  const select = { paymentNo: true }
  const digitsOf = (paymentNo: string) => paymentNo.slice(series.length)
  const valueOf = (paymentNo: string) =>
    /^\d{1,9}$/.test(digitsOf(paymentNo)) ? Number(digitsOf(paymentNo)) : 0

  const last = await db.payment.findFirst({ where, orderBy: { paymentNo: 'desc' }, select })
  let highest = last ? valueOf(last.paymentNo) : 0
  if (last && (!/^\d{4}$/.test(digitsOf(last.paymentNo)) || highest >= 9999)) {
    const all = await db.payment.findMany({ where, select })
    highest = all.reduce((max, { paymentNo }) => Math.max(max, valueOf(paymentNo)), 0)
  }
  return `${series}${String(highest + 1).padStart(4, '0')}`
}

const ATTEMPTS = 20

/**
 * Run a write again when another one took its number at the same moment.
 *
 * Two payments can look up the last number together and arrive at the same next
 * one; the database accepts the first. The other looks again, so `write` has to
 * ask for the number itself, and a transaction has to be started inside it.
 */
export async function retryTakenNumber<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await write()
    } catch (error) {
      // Taken, or the database picked this one of two that waited for each other
      const again = ['P2002', 'P2034'].includes((error as { code?: string })?.code ?? '')
      if (!again || attempt >= ATTEMPTS) throw error
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 15 * attempt))
    }
  }
}
