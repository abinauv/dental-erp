import { prisma } from '@/lib/prisma'

type Payments = Pick<typeof prisma, 'payment'>

/**
 * The payment numbers of a clinic: PAY-202701-0001, -0002, …
 *
 * Every way of recording a payment takes its number here, so that they share one
 * series. They used to count each in its own way, all from "the last payment",
 * and a number could be taken already. Numbers from then stay as they are: none
 * of them looks like the ones of this series, except those made at the desk,
 * which it continues.
 *
 * For a single payment use nextPaymentNo. An import, which saves hundreds at
 * once, calls load() and then next() for each.
 */
export class PaymentNumbers {
  private series = ''
  private highest = 0

  constructor(
    private readonly db: Payments,
    private readonly hospitalId: string
  ) {}

  /**
   * Go on from the last number in the database.
   *
   * Numbers compare as text there, which is the same as by value only while they
   * have four digits. An imported payment can carry any number, and 9999 is
   * followed by 10000, so when the last one isn't four digits the whole month is
   * read and compared by value.
   */
  async load(): Promise<void> {
    const now = new Date()
    this.series = `PAY-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-`
    const where = { hospitalId: this.hospitalId, paymentNo: { startsWith: this.series } }
    const select = { paymentNo: true }

    const last = await this.db.payment.findFirst({ where, orderBy: { paymentNo: 'desc' }, select })
    this.highest = last ? this.valueOf(last.paymentNo) : 0
    if (last && (!/^\d{4}$/.test(this.digitsOf(last.paymentNo)) || this.highest >= 9999)) {
      const all = await this.db.payment.findMany({ where, select })
      this.highest = all.reduce((max, { paymentNo }) => Math.max(max, this.valueOf(paymentNo)), 0)
    }
  }

  next(): string {
    this.highest++
    return `${this.series}${String(this.highest).padStart(4, '0')}`
  }

  /** An imported payment brings a number of its own. If it is one of ours, go on after it. */
  used(paymentNo: string): void {
    // The database takes upper and lower case for the same.
    if (paymentNo.toUpperCase().startsWith(this.series)) {
      this.highest = Math.max(this.highest, this.valueOf(paymentNo))
    }
  }

  private digitsOf(paymentNo: string): string {
    return paymentNo.slice(this.series.length)
  }

  private valueOf(paymentNo: string): number {
    const digits = this.digitsOf(paymentNo)
    return /^\d{1,9}$/.test(digits) ? Number(digits) : 0
  }
}

/** The next payment number of a clinic, for one payment. See PaymentNumbers. */
export async function nextPaymentNo(db: Payments, hospitalId: string): Promise<string> {
  const numbers = new PaymentNumbers(db, hospitalId)
  await numbers.load()
  return numbers.next()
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
