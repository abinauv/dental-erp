import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getGateway } from '@/lib/payment-gateways'
import { reservePendingPayment } from '@/lib/payment-gateways/settle'
import { logger } from '@/lib/logger'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { translateError } from '@/lib/i18n/api-messages'
import { runWithCapabilityContext, runWithSystemContext } from '@/lib/audit-context'

/**
 * POST: Create a payment order using a payment link token (no auth required).
 * Used by the public /pay/[token] page.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { token, amount } = body as { token: string; amount: number }

    if (!token) {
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

    // Resolve which clinic the secret link token belongs to first.
    const linkRef = await runWithSystemContext({ reason: 'capability-lookup' }, () =>
      prisma.paymentLink.findUnique({
        where: { token },
        select: { id: true, hospitalId: true },
      })
    )

    if (!linkRef || typeof linkRef.hospitalId !== 'string' || !linkRef.hospitalId) {
      return NextResponse.json(
        { error: await translateError('Invalid payment link') },
        { status: 404 }
      )
    }

    return await runWithCapabilityContext(
      { capability: 'payment-link', hospitalId: linkRef.hospitalId },
      async () => {
        // Look up payment link inside its clinic capability context.
        const link = await prisma.paymentLink.findUnique({
          where: { token },
          include: {
            invoice: {
              include: {
                patient: {
                  select: { firstName: true, lastName: true, email: true, phone: true },
                },
                hospital: { select: { name: true } },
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

        const payAmount = Math.min(amount || balance, balance)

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

        // Reserve a PENDING payment so a webhook can settle this order even if
        // the payer never returns to the page. Best-effort — don't block checkout.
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
            { err: order.orderId, reserveErr },
            'Failed to reserve pending payment for order'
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
      }
    )
  } catch (err: unknown) {
    logger.error({ err }, 'Public order error:')
    const message = err instanceof Error ? err.message : 'Failed to create order'
    return NextResponse.json({ error: await translateError(message) }, { status: 500 })
  }
}
