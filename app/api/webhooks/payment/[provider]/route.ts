import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getGateway } from '@/lib/payment-gateways'
import type { GatewayCredentials } from '@/lib/payment-gateways'
import { settlePayment } from '@/lib/payment-gateways/settle'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { runWithSystemContext } from '@/lib/audit-context'

const SUPPORTED_PROVIDERS = new Set(['razorpay', 'phonepe', 'paytm'])

/**
 * Per-provider signing secret: a dedicated webhook secret if configured, or the
 * provider's own API/salt/merchant secret (the historical default).
 */
function resolveWebhookSecret(provider: string, credentials: GatewayCredentials): string {
  if (credentials.webhookSecret) return credentials.webhookSecret
  switch (provider) {
    case 'razorpay':
      return credentials.razorpayKeySecret || ''
    case 'phonepe':
      return credentials.phonepeSaltKey || ''
    case 'paytm':
      return credentials.paytmMerchantKey || ''
    default:
      return ''
  }
}

/**
 * Webhook handler for payment gateway callbacks.
 * Dynamic route: /api/webhooks/payment/razorpay, /api/webhooks/payment/phonepe, /api/webhooks/payment/paytm
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  try {
    const { provider } = await params
    if (!SUPPORTED_PROVIDERS.has(provider)) {
      return NextResponse.json({ error: `Unknown provider: ${provider}` }, { status: 400 })
    }

    const rawBody = await req.text()
    const signature = req.headers.get('x-razorpay-signature') || req.headers.get('x-verify') || ''

    // Parse the webhook payload
    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(rawBody)
    } catch {
      return NextResponse.json({ error: await translateError('Invalid JSON') }, { status: 400 })
    }

    // Reject unsigned header-based webhooks before touching the database.
    if ((provider === 'razorpay' || provider === 'phonepe') && !signature) {
      logger.warn({ provider }, 'Webhook: missing signature header')
      return NextResponse.json({ status: 'invalid_signature' }, { status: 401 })
    }

    // Determine the gateway order ID from the webhook payload based on provider,
    // and whether the event reports a successful payment. Gateways also send
    // signed webhooks for failed payments, refunds and other events; only a
    // success may settle an invoice.
    let gatewayOrderId: string | null = null
    let succeeded = false

    switch (provider) {
      case 'razorpay': {
        const entity = (payload.payload as Record<string, unknown>)?.payment as Record<
          string,
          unknown
        >
        const paymentEntity = entity?.entity as Record<string, string> | undefined
        gatewayOrderId = paymentEntity?.order_id || null
        succeeded = payload.event === 'payment.captured' || payload.event === 'order.paid'
        break
      }
      case 'phonepe': {
        // PhonePe sends base64 encoded response
        const base64Response = payload.response as string
        if (base64Response) {
          try {
            const decoded = JSON.parse(Buffer.from(base64Response, 'base64').toString('utf8'))
            gatewayOrderId = decoded.data?.merchantTransactionId || null
            succeeded = decoded.success === true && decoded.code === 'PAYMENT_SUCCESS'
          } catch {
            // ignore parse errors
          }
        }
        break
      }
      case 'paytm': {
        const paytmBody = payload.body as Record<string, string> | undefined
        gatewayOrderId = paytmBody?.ORDERID || null
        succeeded = paytmBody?.STATUS === 'TXN_SUCCESS'
        break
      }
    }

    if (!gatewayOrderId) {
      logger.error('Webhook: could not extract order ID from payload')
      return NextResponse.json({ status: 'ok' }) // Acknowledge but skip
    }

    // Find the payment reserved for this order at order-creation time. It carries
    // the hospital and invoice the order maps to — without it there is no reliable
    // way to resolve either from the gateway's order id alone. This read-only
    // lookup happens before the clinic is known.
    const existingPayment = await runWithSystemContext({ reason: 'payment-webhook-lookup' }, () =>
      prisma.payment.findFirst({
        where: { gatewayOrderId },
        select: { hospitalId: true, id: true, status: true, invoiceId: true, amount: true },
      })
    )

    if (!existingPayment) {
      // Return the same response as a bad signature so callers cannot probe
      // whether an order id exists. Nothing is settled.
      logger.error({ err: gatewayOrderId }, 'Webhook: no payment record for order')
      return NextResponse.json({ status: 'invalid_signature' }, { status: 401 })
    }

    // The tenant's signing secret is per-hospital, so the order lookup above is
    // required to locate it. Everything after this is pinned to that hospital.
    return await runWithSystemContext(
      { reason: 'payment-webhook', hospitalId: existingPayment.hospitalId },
      async () => {
        const gatewayResult = await getGateway(existingPayment.hospitalId)
        if (!gatewayResult) {
          logger.error({ err: gatewayOrderId }, 'Webhook: gateway config missing or disabled')
          return NextResponse.json({ status: 'webhook_not_configured' }, { status: 503 })
        }

        const { gateway, credentials } = gatewayResult

        if (credentials.provider && credentials.provider.toLowerCase() !== provider) {
          logger.error(
            { provider, configuredProvider: credentials.provider, gatewayOrderId },
            'Webhook: provider does not match configured gateway'
          )
          return NextResponse.json({ status: 'invalid_signature' }, { status: 401 })
        }

        const secret = resolveWebhookSecret(provider, credentials)
        if (!secret) {
          logger.error({ gatewayOrderId, provider }, 'Webhook: no signing secret configured')
          return NextResponse.json({ status: 'webhook_not_configured' }, { status: 503 })
        }

        const verified = gateway.verifyWebhook(rawBody, signature, secret)
        if (!verified) {
          logger.error({ err: gatewayOrderId }, 'Webhook: signature verification failed for order')
          return NextResponse.json({ status: 'invalid_signature' }, { status: 401 })
        }

        if (existingPayment.status === 'COMPLETED') {
          return NextResponse.json({ status: 'already_processed' })
        }

        if (!succeeded) {
          logger.info(
            { gatewayOrderId, provider },
            'Webhook: not a successful payment, not settling'
          )
          return NextResponse.json({ status: 'ignored' })
        }

        // Settle the reserved payment and apply it to the invoice. Idempotent with the
        // client-side verify flow — whichever runs first wins; the other is a no-op.
        await settlePayment({
          hospitalId: existingPayment.hospitalId,
          invoiceId: existingPayment.invoiceId,
          gatewayOrderId,
          provider,
          amount: Number(existingPayment.amount),
          gatewayStatus: 'captured',
          notes: `Online payment via ${provider} (webhook)`,
        })

        return NextResponse.json({ status: 'ok' })
      }
    )
  } catch (err) {
    logger.error({ err }, 'Webhook processing error:')
    // Transient server errors get a 5xx so the gateway retries delivery.
    return NextResponse.json({ status: 'error_logged' }, { status: 500 })
  }
}
