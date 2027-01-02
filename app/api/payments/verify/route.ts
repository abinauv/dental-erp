import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { getGateway } from '@/lib/payment-gateways'
import { settlePayment } from '@/lib/payment-gateways/settle'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

export async function POST(req: NextRequest) {
  try {
    const { error, user, hospitalId } = await requireAuthAndRole([
      'ADMIN',
      'ACCOUNTANT',
      'RECEPTIONIST',
    ])
    if (error || !user || !hospitalId) {
      return (
        error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
      )
    }

    const body = await req.json()
    const { invoiceId, orderId, paymentId, signature, ...extra } = body as {
      invoiceId: string
      orderId: string
      paymentId: string
      signature: string
      [key: string]: unknown
    }

    if (!invoiceId || !orderId || !paymentId) {
      return NextResponse.json(
        { error: await translateError('invoiceId, orderId, paymentId are required') },
        { status: 400 }
      )
    }

    // Fetch invoice
    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, hospitalId },
    })

    if (!invoice) {
      return NextResponse.json(
        { error: await translateError('Invoice not found') },
        { status: 404 }
      )
    }

    // Get gateway
    const gatewayResult = await getGateway(hospitalId)
    if (!gatewayResult) {
      return NextResponse.json(
        { error: await translateError('Payment gateway is not configured') },
        { status: 400 }
      )
    }

    const { gateway } = gatewayResult

    // Verify payment with gateway
    const result = await gateway.verifyPayment({
      orderId,
      paymentId,
      signature: signature || '',
      ...extra,
    })

    if (!result.verified) {
      return NextResponse.json(
        { error: await translateError('Payment verification failed'), status: result.status },
        { status: 400 }
      )
    }

    // Settle the payment saved with the order and apply it to the invoice.
    // Idempotent: if the webhook already settled this order, this is a no-op.
    const settlement = await settlePayment({
      hospitalId,
      invoiceId: invoice.id,
      gatewayOrderId: orderId,
      provider: gatewayResult.credentials.provider,
      amount: result.amount,
      gatewayPaymentId: paymentId,
      transactionId: result.transactionId,
      gatewayStatus: result.status,
      notes: `Online payment via ${gatewayResult.credentials.provider}`,
    })

    if (!settlement) {
      return NextResponse.json(
        {
          error: await translateError(
            'This payment is not linked to an invoice here. Please contact the clinic.'
          ),
        },
        { status: 409 }
      )
    }

    return NextResponse.json({
      success: true,
      payment: {
        id: settlement.paymentId,
        paymentNo: settlement.paymentNo,
        amount: settlement.amount,
        transactionId: result.transactionId,
        status: 'COMPLETED',
      },
    })
  } catch (err: unknown) {
    logger.error({ err }, 'Payment verification error:')
    const message = err instanceof Error ? err.message : 'Payment verification failed'
    return NextResponse.json({ error: await translateError(message) }, { status: 500 })
  }
}
