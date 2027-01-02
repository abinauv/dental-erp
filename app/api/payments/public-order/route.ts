import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getGateway } from '@/lib/payment-gateways'
import { reservePendingPayment } from '@/lib/payment-gateways/settle'
import { logger } from '@/lib/logger'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { translateError } from '@/lib/i18n/api-messages'
import { chargesInRupees, RUPEES_ONLY } from '@/lib/payment-gateways/currency'
import { moneyFrom } from '@/lib/money'
import { isPayable } from '@/lib/invoice-status'

/**
 * POST: Create a payment order using a payment link token (no auth required).
 * Used by the public /pay/[token] page.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { token, amount } = body as { token: unknown; amount?: unknown }

    if (typeof token !== 'string' || !token) {
      return NextResponse.json(
        { error: await translateError('Token is required') },
        { status: 400 }
      )
    }

    // Unauthenticated endpoint: throttle per IP and per link token.
    const WINDOW = 10 * 60 * 1000
    const [byIp, byToken] = await Promise.all([
      checkRateLimit(`pay-order-ip:${getClientIp(req)}`, 30, WINDOW),
      checkRateLimit(`pay-order:${token}`, 15, WINDOW),
    ])
    if (!byIp.allowed || !byToken.allowed) {
      return NextResponse.json(
        { error: await translateError('Too many requests. Please try again later.') },
        { status: 429 }
      )
    }

    // Look up payment link
    const link = await prisma.paymentLink.findUnique({
      where: { token },
      include: {
        invoice: {
          include: {
            patient: {
              select: { firstName: true, lastName: true, email: true, phone: true },
            },
            hospital: { select: { name: true, currency: true } },
          },
        },
      },
    })

    if (!link) {
      return NextResponse.json(
        { error: await translateError('Invalid payment link') },
        { status: 404 }
      )
    }

    // Validate link
    if (link.usedAt) {
      return NextResponse.json(
        { error: await translateError('This payment link has already been used') },
        { status: 400 }
      )
    }
    if (new Date() > new Date(link.expiresAt)) {
      return NextResponse.json(
        { error: await translateError('This payment link has expired') },
        { status: 400 }
      )
    }

    const balance = Number(link.invoice.balanceAmount)
    if (balance <= 0) {
      return NextResponse.json(
        { error: await translateError('Invoice is already paid') },
        { status: 400 }
      )
    }

    if (!isPayable(link.invoice.status)) {
      return NextResponse.json(
        { error: await translateError('This invoice is not open for payment') },
        { status: 400 }
      )
    }

    if (!chargesInRupees(link.invoice.hospital)) {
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

    // Get gateway for this hospital
    const gatewayResult = await getGateway(link.hospitalId)
    if (!gatewayResult) {
      return NextResponse.json(
        { error: await translateError('Payment gateway is not configured') },
        { status: 400 }
      )
    }

    const { gateway, credentials } = gatewayResult

    const order = await gateway.createOrder({
      amount: payAmount,
      currency: 'INR',
      invoiceId: link.invoice.id,
      receipt: link.invoice.invoiceNo,
      customerName: `${link.invoice.patient.firstName} ${link.invoice.patient.lastName}`,
      customerEmail: link.invoice.patient.email || undefined,
      customerPhone: link.invoice.patient.phone,
    })

    // Save the order before the customer can pay it. The webhook and the
    // confirmation find the invoice through it: money paid for an order that
    // wasn't saved would be missing here. So without it, there is no checkout.
    try {
      await reservePendingPayment({
        hospitalId: link.hospitalId,
        invoiceId: link.invoice.id,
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

    const checkoutConfig = gateway.getCheckoutConfig(order, credentials)

    return NextResponse.json({
      success: true,
      order: {
        orderId: order.orderId,
        amount: payAmount,
        provider: order.provider,
      },
      checkout: checkoutConfig,
    })
  } catch (err: unknown) {
    logger.error({ err }, 'Public order error:')
    const message = err instanceof Error ? err.message : 'Failed to create order'
    return NextResponse.json({ error: await translateError(message) }, { status: 500 })
  }
}
