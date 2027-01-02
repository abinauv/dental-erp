import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { changePaid, withInvoice } from '@/lib/invoice-payments'
import { moneyFrom } from '@/lib/money'

// POST - Record a refund for a payment. The gateway isn't asked to send anything
// back: for an online payment the clinic does that there.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    // Check if user has permission
    if (!['ADMIN', 'ACCOUNTANT'].includes(session.user.role)) {
      return NextResponse.json(
        { error: await translateError("You don't have permission to process refunds") },
        { status: 403 }
      )
    }

    const { id } = await params
    const body = await request.json()

    const { refundAmount, refundReason } = body

    // Validate refund amount
    const refund = moneyFrom(refundAmount)
    if (!refund) {
      return NextResponse.json(
        { error: await translateError('Valid refund amount is required') },
        { status: 400 }
      )
    }

    // Check if payment exists
    const existingPayment = await prisma.payment.findUnique({
      where: { id, hospitalId },
      select: { invoiceId: true },
    })

    const result =
      existingPayment &&
      (await withInvoice(hospitalId, existingPayment.invoiceId, async (tx, invoice) => {
        const payment = await tx.payment.findUniqueOrThrow({ where: { id } })

        // Once: a refunded payment isn't a completed one any more
        if (payment.status === 'REFUNDED') {
          return { error: 'Payment has already been refunded' }
        }
        if (payment.status !== 'COMPLETED') {
          return { error: 'Can only refund completed payments' }
        }
        if (refund.gt(payment.amount)) {
          return {
            error: 'Refund amount ({refund}) exceeds payment amount ({amount})',
            values: { refund: refund.toNumber(), amount: String(payment.amount) },
          }
        }

        await tx.payment.update({
          where: { id },
          data: {
            status: 'REFUNDED',
            refundAmount: refund,
            refundDate: new Date(),
            refundReason,
          },
        })
        await changePaid(tx, invoice, refund.negated())
        return { gateway: payment.gateway }
      }))

    if (!result) {
      return NextResponse.json(
        { error: await translateError('Payment not found') },
        { status: 404 }
      )
    }
    if (result.error) {
      return NextResponse.json(
        { error: await translateError(result.error, result.values) },
        { status: 400 }
      )
    }

    // Return updated payment with invoice
    const updatedPayment = await prisma.payment.findUnique({
      where: { id, hospitalId },
      include: {
        invoice: {
          select: {
            id: true,
            invoiceNo: true,
            totalAmount: true,
            paidAmount: true,
            balanceAmount: true,
            status: true,
            patient: {
              select: {
                id: true,
                patientId: true,
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
    })

    return NextResponse.json({
      message: result.gateway
        ? 'Refund recorded. Send the money back at the payment gateway: DentalERP does not do that.'
        : 'Refund recorded',
      sentByGateway: false,
      payment: updatedPayment,
    })
  } catch (error) {
    logger.error({ err: error }, 'Error processing refund:')
    return NextResponse.json(
      { error: await translateError('Failed to process refund') },
      { status: 500 }
    )
  }
}
