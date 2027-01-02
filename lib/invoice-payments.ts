import { prisma } from '@/lib/prisma'
import { Prisma } from '@/lib/generated/prisma/client'
import type { Invoice } from '@/lib/generated/prisma/client'
import { nextPaymentNo, retryTakenNumber } from '@/lib/payment-number'

export type Tx = Prisma.TransactionClient

/**
 * Work on an invoice's money, one at a time per invoice.
 *
 * The invoice row is locked first and read after that, so what `work` gets is what
 * is true until it has finished: two payments at the same moment follow each
 * other instead of both adding to the same old total. Read anything else that
 * must be current inside `work`, through `tx`. Null when the clinic has no such
 * invoice.
 */
export function withInvoice<T>(
  hospitalId: string,
  invoiceId: string,
  work: (tx: Tx, invoice: Invoice) => Promise<T>
): Promise<T | null> {
  return retryTakenNumber(() =>
    prisma.$transaction(
      async (tx) => {
        // Nothing may be read before this: a transaction keeps seeing the
        // database as it was at its first read.
        await tx.$queryRaw`SELECT id FROM \`Invoice\` WHERE id = ${invoiceId} AND hospitalId = ${hospitalId} FOR UPDATE`
        const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, hospitalId } })
        return invoice && (await work(tx, invoice))
      },
      { maxWait: 10_000, timeout: 20_000 }
    )
  )
}

/**
 * Add a payment to what was paid on an invoice, or take a refund (a negative
 * `change`) from it, with the open amount and the status that follow. A
 * cancelled invoice stays cancelled. Call it inside withInvoice.
 */
export async function changePaid(tx: Tx, invoice: Invoice, change: Prisma.Decimal): Promise<void> {
  const paidAmount = invoice.paidAmount.plus(change)
  const open = invoice.totalAmount.minus(paidAmount)
  const status =
    invoice.status === 'CANCELLED'
      ? 'CANCELLED'
      : open.lte(0)
        ? 'PAID'
        : paidAmount.gt(0)
          ? 'PARTIALLY_PAID'
          : change.lt(0)
            ? 'REFUNDED'
            : invoice.status
  await tx.invoice.update({
    where: { id: invoice.id },
    data: { paidAmount, balanceAmount: Prisma.Decimal.max(0, open), status },
  })
}

/**
 * Cancel an invoice. It stays, with its payments and with the checkouts that were
 * opened for it: if somebody still pays in one of them, the money is recorded here
 * and can be given back. What is left of its payment plan is waived. Call it inside
 * withInvoice.
 */
export async function cancelInvoice(tx: Tx, invoice: Invoice): Promise<Invoice> {
  const plans = { invoiceId: invoice.id, status: 'ACTIVE' as const }
  await tx.paymentPlanSchedule.updateMany({
    where: { plan: plans, status: { in: ['PENDING', 'OVERDUE'] } },
    data: { status: 'WAIVED' },
  })
  await tx.paymentPlan.updateMany({
    where: plans,
    data: { status: 'CANCELLED', nextDueDate: null },
  })
  return tx.invoice.update({ where: { id: invoice.id }, data: { status: 'CANCELLED' } })
}

/** Record a payment that was received, and apply it. Call it inside withInvoice. */
export async function recordPayment(
  tx: Tx,
  invoice: Invoice,
  payment: Omit<
    Prisma.PaymentUncheckedCreateInput,
    'hospitalId' | 'invoiceId' | 'paymentNo' | 'status' | 'amount'
  > & { amount: Prisma.Decimal }
) {
  const created = await tx.payment.create({
    data: {
      ...payment,
      hospitalId: invoice.hospitalId,
      invoiceId: invoice.id,
      paymentNo: await nextPaymentNo(tx, invoice.hospitalId),
      status: 'COMPLETED',
    },
  })
  await changePaid(tx, invoice, payment.amount)
  return created
}
