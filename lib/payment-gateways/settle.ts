import { prisma } from '@/lib/prisma'
import { Prisma } from '@/lib/generated/prisma/client'
import { changePaid, withInvoice } from '@/lib/invoice-payments'
import { nextPaymentNo, retryTakenNumber } from '@/lib/payment-number'
import { logger } from '@/lib/logger'

/**
 * Save a PENDING payment row when a gateway order is created, keyed by
 * gatewayOrderId. It ties the order to its clinic and invoice, and nothing is
 * settled without it: an order that couldn't be saved must not reach the payer,
 * because nobody could tell later what was paid. So let this error through.
 *
 * Does NOT touch the invoice — the invoice is only updated on settlement.
 * Idempotent: a second call for the same order is a no-op.
 */
export async function reservePendingPayment(input: {
  hospitalId: string
  invoiceId: string
  gatewayOrderId: string
  amount: number
  provider: string
  notes?: string
}): Promise<void> {
  await retryTakenNumber(() =>
    prisma.$transaction(async (tx) => {
      const existing = await tx.payment.findFirst({
        where: { hospitalId: input.hospitalId, gatewayOrderId: input.gatewayOrderId },
        select: { id: true },
      })
      if (existing) return

      await tx.payment.create({
        data: {
          hospitalId: input.hospitalId,
          paymentNo: await nextPaymentNo(tx, input.hospitalId),
          invoiceId: input.invoiceId,
          amount: input.amount,
          paymentMethod: 'ONLINE',
          status: 'PENDING',
          gateway: input.provider.toLowerCase(),
          gatewayOrderId: input.gatewayOrderId,
          notes: input.notes ?? `Online payment initiated via ${input.provider}`,
        },
      })
    })
  )
}

export interface SettleResult {
  outcome: 'settled' | 'already_processed'
  paymentId: string
  paymentNo: string
  amount: number
}

/**
 * Record a completed online payment and apply it to its invoice, once.
 *
 * Safe to call from the client-side verify flow AND the gateway webhook for the
 * same order: whichever arrives first settles it; the second returns
 * `already_processed`. A payment that was refunded has been processed too, and
 * stays refunded however often its confirmation arrives.
 *
 * Null for an order this clinic never saved (see reservePendingPayment): what it
 * was for isn't known, so it is logged for the clinic to look up, not credited.
 */
export async function settlePayment(input: {
  hospitalId: string
  invoiceId: string
  gatewayOrderId: string
  provider: string
  amount?: number
  gatewayPaymentId?: string | null
  transactionId?: string | null
  gatewayStatus?: string | null
  notes?: string
}): Promise<SettleResult | null> {
  const saved = await prisma.payment.findFirst({
    where: { hospitalId: input.hospitalId, gatewayOrderId: input.gatewayOrderId },
    select: { id: true, invoiceId: true },
  })
  if (!saved) {
    logger.warn(
      {
        gatewayOrderId: input.gatewayOrderId,
        gatewayPaymentId: input.gatewayPaymentId,
        invoiceId: input.invoiceId,
      },
      'Online payment for an order that was never saved here: not credited, check it at the gateway'
    )
    return null
  }

  // A saved order belongs to exactly one invoice. Never apply it to a
  // different one, whatever invoice the caller names.
  if (saved.invoiceId !== input.invoiceId) {
    throw new Error('Payment order does not belong to this invoice')
  }

  const result = await withInvoice(
    input.hospitalId,
    saved.invoiceId,
    async (tx, invoice): Promise<SettleResult> => {
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: saved.id } })
      if (payment.status === 'COMPLETED' || payment.status === 'REFUNDED') {
        return {
          outcome: 'already_processed',
          paymentId: payment.id,
          paymentNo: payment.paymentNo,
          amount: payment.amount.toNumber(),
        }
      }

      // The amount the gateway reports, or the one the order was made for.
      const amount = input.amount ? new Prisma.Decimal(input.amount.toFixed(2)) : payment.amount
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'COMPLETED',
          amount,
          paymentDate: new Date(),
          gateway: input.provider.toLowerCase(),
          gatewayPaymentId: input.gatewayPaymentId ?? undefined,
          transactionId: input.transactionId ?? undefined,
          gatewayStatus: input.gatewayStatus ?? undefined,
          ...(input.notes && { notes: input.notes }),
        },
      })
      await changePaid(tx, invoice, amount)
      return {
        outcome: 'settled',
        paymentId: payment.id,
        paymentNo: payment.paymentNo,
        amount: amount.toNumber(),
      }
    }
  )
  if (!result) throw new Error('Invoice not found')
  return result
}
