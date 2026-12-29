import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { getGateway } from '@/lib/payment-gateways'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// POST - Process refund for a payment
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

    const { refundReason } = body
    const refundAmount = Number(body.refundAmount)

    // Validate refund amount
    if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
      return NextResponse.json(
        { error: await translateError('Valid refund amount is required') },
        { status: 400 }
      )
    }

    // Check if payment exists
    const existingPayment = await prisma.payment.findUnique({
      where: { id, hospitalId },
      include: {
        invoice: true,
      },
    })

    if (!existingPayment) {
      return NextResponse.json(
        { error: await translateError('Payment not found') },
        { status: 404 }
      )
    }

    if (existingPayment.status === 'REFUND_PENDING') {
      return NextResponse.json(
        {
          error: await translateError(
            'A gateway refund is already pending; verify its status with the provider before retrying'
          ),
        },
        { status: 409 }
      )
    }

    // Only allow refund on completed payments
    if (existingPayment.status !== 'COMPLETED') {
      return NextResponse.json(
        { error: await translateError('Can only refund completed payments') },
        { status: 400 }
      )
    }

    // Check if already refunded
    if (existingPayment.refundAmount && Number(existingPayment.refundAmount) > 0) {
      return NextResponse.json(
        { error: await translateError('Payment has already been refunded') },
        { status: 400 }
      )
    }

    // Check if refund amount exceeds payment amount
    if (refundAmount > Number(existingPayment.amount)) {
      return NextResponse.json(
        {
          error: await translateError(
            'Refund amount ({refund}) exceeds payment amount ({amount})',
            { refund: refundAmount, amount: String(existingPayment.amount) }
          ),
        },
        { status: 400 }
      )
    }

    if (refundAmount > Number(existingPayment.invoice.paidAmount)) {
      return NextResponse.json(
        { error: await translateError('Refund exceeds the amount paid on this invoice') },
        { status: 400 }
      )
    }

    if (existingPayment.paymentMethod === 'ONLINE' && !existingPayment.gateway) {
      return NextResponse.json(
        { error: await translateError('Online payment is missing its gateway record') },
        { status: 409 }
      )
    }

    const gatewayResult = existingPayment.gateway ? await getGateway(hospitalId) : null
    if (
      existingPayment.gateway &&
      (!gatewayResult ||
        gatewayResult.credentials.provider.toLowerCase() !== existingPayment.gateway.toLowerCase())
    ) {
      return NextResponse.json(
        {
          error: await translateError(
            'The payment gateway is unavailable or differs from the gateway used for this payment'
          ),
        },
        { status: 409 }
      )
    }

    const gatewayPaymentId = existingPayment.gatewayPaymentId || existingPayment.transactionId || ''
    if (existingPayment.gateway && !gatewayPaymentId) {
      return NextResponse.json(
        { error: await translateError('Payment is missing its gateway transaction id') },
        { status: 409 }
      )
    }

    // Reserve the refund before calling an external provider. A concurrent
    // request then cannot submit a duplicate refund for the same payment.
    const reservation = await prisma.payment.updateMany({
      where: { id, hospitalId, status: 'COMPLETED', refundAmount: null },
      data: {
        status: 'REFUND_PENDING',
        refundAmount,
        refundReason: refundReason || null,
        gatewayRefundStatus: existingPayment.gateway ? 'REQUESTING' : null,
      },
    })
    if (reservation.count !== 1) {
      return NextResponse.json(
        { error: await translateError('A refund is already in progress or has been processed') },
        { status: 409 }
      )
    }

    let gatewayRefund: { refundId: string; status: string } | undefined
    if (gatewayResult && existingPayment.gateway) {
      try {
        const result = await gatewayResult.gateway.initiateRefund({
          paymentId: gatewayPaymentId,
          amount: refundAmount,
          reason: refundReason,
        })
        const providerStatus = result.status.toUpperCase().replace(/[\s-]+/g, '_')
        const failedStatuses = ['FAILED', 'REFUND_FAILED', 'TXN_FAILURE', 'REJECTED']
        if (!result.success || failedStatuses.includes(providerStatus)) {
          await prisma.payment.updateMany({
            where: { id, hospitalId, status: 'REFUND_PENDING', gatewayRefundStatus: 'REQUESTING' },
            data: {
              status: 'COMPLETED',
              refundAmount: null,
              refundReason: null,
              gatewayRefundStatus: null,
            },
          })
          return NextResponse.json(
            { error: await translateError('The payment gateway rejected the refund') },
            { status: 502 }
          )
        }

        const completedStatuses = [
          'COMPLETED',
          'PROCESSED',
          'REFUND_SUCCESS',
          'TXN_SUCCESS',
          'SUCCESS',
        ]
        gatewayRefund = { refundId: result.refundId, status: providerStatus }
        if (!completedStatuses.includes(providerStatus)) {
          await prisma.payment.updateMany({
            where: { id, hospitalId, status: 'REFUND_PENDING' },
            data: {
              gatewayRefundId: result.refundId,
              gatewayRefundStatus: providerStatus,
            },
          })
          return NextResponse.json(
            {
              message: 'Refund request accepted by the gateway and is pending settlement',
              refundStatus: providerStatus,
              refundId: result.refundId,
            },
            { status: 202 }
          )
        }
      } catch (gatewayError) {
        logger.error(
          { err: gatewayError, paymentId: id },
          'Gateway refund outcome is unknown; refund remains reserved for reconciliation'
        )
        await prisma.payment.updateMany({
          where: { id, hospitalId, status: 'REFUND_PENDING', gatewayRefundStatus: 'REQUESTING' },
          data: { gatewayRefundStatus: 'UNKNOWN' },
        })
        return NextResponse.json(
          {
            error: await translateError(
              'Gateway refund outcome is unknown; verify it with the provider before retrying'
            ),
          },
          { status: 502 }
        )
      }
    }

    await prisma.$transaction(async (tx) => {
      const finalized = await tx.payment.updateMany({
        where: {
          id,
          hospitalId,
          status: 'REFUND_PENDING',
          refundAmount,
        },
        data: {
          status: 'REFUNDED',
          refundDate: new Date(),
          gatewayRefundId: gatewayRefund?.refundId,
          gatewayRefundStatus: gatewayRefund?.status,
        },
      })
      if (finalized.count !== 1) {
        throw new Error('Refund reservation could not be finalized')
      }

      const newPaidAmount = Math.max(0, Number(existingPayment.invoice.paidAmount) - refundAmount)
      const newBalanceAmount = Math.max(
        0,
        Number(existingPayment.invoice.totalAmount) - newPaidAmount
      )
      const newStatus =
        newPaidAmount <= 0 ? 'REFUNDED' : newBalanceAmount > 0 ? 'PARTIALLY_PAID' : 'PAID'

      await tx.invoice.update({
        where: { id: existingPayment.invoiceId, hospitalId },
        data: {
          paidAmount: newPaidAmount,
          balanceAmount: newBalanceAmount,
          status: newStatus,
        },
      })
    })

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
      message: gatewayResult
        ? 'Refund processed successfully through the payment gateway'
        : 'Refund recorded locally; process the offline refund separately',
      refundProcessedByGateway: !!gatewayResult,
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
