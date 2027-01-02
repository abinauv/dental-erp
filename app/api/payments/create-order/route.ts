import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { getGateway } from '@/lib/payment-gateways'
import { reservePendingPayment } from '@/lib/payment-gateways/settle'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { chargesInRupees, RUPEES_ONLY } from '@/lib/payment-gateways/currency'
import { moneyFrom } from '@/lib/money'
import { isPayable } from '@/lib/invoice-status'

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
    const { invoiceId, amount } = body as {
      invoiceId: string
      amount?: number
    }

    if (!invoiceId) {
      return NextResponse.json(
        { error: await translateError('invoiceId is required') },
        { status: 400 }
      )
    }

    // Fetch invoice and validate
    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, hospitalId },
      include: {
        patient: {
          select: { firstName: true, lastName: true, email: true, phone: true },
        },
        hospital: { select: { name: true, currency: true } },
      },
    })

    if (!invoice) {
      return NextResponse.json(
        { error: await translateError('Invoice not found') },
        { status: 404 }
      )
    }

    const balance = Number(invoice.balanceAmount)
    if (balance <= 0) {
      return NextResponse.json(
        { error: await translateError('Invoice is already fully paid') },
        { status: 400 }
      )
    }

    if (!isPayable(invoice.status)) {
      return NextResponse.json(
        { error: await translateError('This invoice is not open for payment') },
        { status: 400 }
      )
    }

    if (!chargesInRupees(invoice.hospital)) {
      return NextResponse.json({ error: await translateError(RUPEES_ONLY) }, { status: 400 })
    }

    const asked = amount == null ? balance : (moneyFrom(amount)?.toNumber() ?? 0)
    const payAmount = Math.min(asked, balance)
    if (payAmount <= 0) {
      return NextResponse.json(
        { error: await translateError('Invalid payment amount') },
        { status: 400 }
      )
    }

    // Get gateway
    const gatewayResult = await getGateway(hospitalId)
    if (!gatewayResult) {
      return NextResponse.json(
        { error: await translateError('Payment gateway is not configured or not enabled') },
        { status: 400 }
      )
    }

    const { gateway, credentials } = gatewayResult

    // Create order with the gateway
    const order = await gateway.createOrder({
      amount: payAmount,
      currency: 'INR',
      invoiceId: invoice.id,
      receipt: invoice.invoiceNo,
      customerName: `${invoice.patient.firstName} ${invoice.patient.lastName}`,
      customerEmail: invoice.patient.email || undefined,
      customerPhone: invoice.patient.phone,
    })

    // Save the order before the customer can pay it. The webhook and the
    // confirmation find the invoice through it: money paid for an order that
    // wasn't saved would be missing here. So without it, there is no checkout.
    try {
      await reservePendingPayment({
        hospitalId,
        invoiceId: invoice.id,
        gatewayOrderId: order.orderId,
        amount: payAmount,
        provider: order.provider,
      })
    } catch (reserveErr) {
      logger.error(
        { err: reserveErr, gatewayOrderId: order.orderId },
        'Online payment not started: its order could not be saved'
      )
      return NextResponse.json(
        {
          error: await translateError(
            'The payment could not be started, and nothing was charged. Please try again.'
          ),
        },
        { status: 503 }
      )
    }

    // Get checkout config for the frontend
    const checkoutConfig = gateway.getCheckoutConfig(order, credentials)

    return NextResponse.json({
      success: true,
      order: {
        orderId: order.orderId,
        amount: payAmount,
        currency: 'INR',
        provider: order.provider,
      },
      checkout: checkoutConfig,
      hospital: { name: invoice.hospital.name },
      patient: {
        name: `${invoice.patient.firstName} ${invoice.patient.lastName}`,
        email: invoice.patient.email,
        phone: invoice.patient.phone,
      },
      invoice: {
        id: invoice.id,
        invoiceNo: invoice.invoiceNo,
        totalAmount: Number(invoice.totalAmount),
        balanceAmount: balance,
      },
    })
  } catch (err: unknown) {
    logger.error({ err }, 'Payment order creation error:')
    const message = err instanceof Error ? err.message : 'Failed to create payment order'
    return NextResponse.json({ error: await translateError(message) }, { status: 500 })
  }
}
