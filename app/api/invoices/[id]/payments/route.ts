import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { generatePaymentNo } from '@/lib/billing-utils'
import type { PaymentMethod } from '@/lib/generated/prisma/enums'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

const PAYMENT_METHODS: ReadonlySet<string> = new Set([
  'CASH',
  'CARD',
  'UPI',
  'BANK_TRANSFER',
  'CHEQUE',
  'INSURANCE',
  'WALLET',
  'ONLINE',
])

function parsePositiveAmount(value: unknown): number | null {
  let n: number
  if (typeof value === 'number') n = value
  else if (typeof value === 'string' && value.trim() !== '') n = Number(value)
  else return null
  return Number.isFinite(n) && n > 0 ? n : null
}

// GET - Get payments for an invoice
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    // Check if invoice exists
    const invoice = await prisma.invoice.findUnique({
      where: { id, hospitalId },
      select: {
        id: true,
        invoiceNo: true,
        totalAmount: true,
        paidAmount: true,
        balanceAmount: true,
      },
    })

    if (!invoice) {
      return NextResponse.json(
        { error: await translateError('Invoice not found') },
        { status: 404 }
      )
    }

    const payments = await prisma.payment.findMany({
      where: { invoiceId: id, hospitalId },
      orderBy: {
        paymentDate: 'desc',
      },
    })

    return NextResponse.json({
      invoice,
      payments,
    })
  } catch (error) {
    logger.error({ err: error }, 'Error fetching payments:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch payments') },
      { status: 500 }
    )
  }
}

// POST - Record a payment for an invoice
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    // Check if user has permission
    if (!['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'].includes(session.user.role)) {
      return NextResponse.json(
        { error: await translateError("You don't have permission to record payments") },
        { status: 403 }
      )
    }

    const { id } = await params
    let body: Record<string, unknown>
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: await translateError('Invalid JSON') }, { status: 400 })
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: await translateError('Invalid JSON') }, { status: 400 })
    }

    const {
      amount,
      paymentMethod,
      paymentDate = new Date(),
      transactionId,
      bankName,
      chequeNumber,
      chequeDate,
      upiId,
      notes,
    } = body as Record<string, any>

    // Validate required fields
    const numericAmount = parsePositiveAmount(amount)
    if (numericAmount === null) {
      return NextResponse.json(
        { error: await translateError('Valid payment amount is required') },
        { status: 400 }
      )
    }

    if (!paymentMethod || typeof paymentMethod !== 'string') {
      return NextResponse.json(
        { error: await translateError('Payment method is required') },
        { status: 400 }
      )
    }
    const normalizedMethod = paymentMethod.trim().toUpperCase()
    if (!PAYMENT_METHODS.has(normalizedMethod)) {
      return NextResponse.json(
        { error: await translateError('Invalid payment method') },
        { status: 400 }
      )
    }

    const parsedPaymentDate = new Date(paymentDate)
    if (Number.isNaN(parsedPaymentDate.getTime())) {
      return NextResponse.json(
        { error: await translateError('Invalid payment date') },
        { status: 400 }
      )
    }
    let parsedChequeDate: Date | null = null
    if (chequeDate !== undefined && chequeDate !== null && chequeDate !== '') {
      parsedChequeDate = new Date(chequeDate)
      if (Number.isNaN(parsedChequeDate.getTime())) {
        return NextResponse.json(
          { error: await translateError('Invalid cheque date') },
          { status: 400 }
        )
      }
    }
    for (const [field, value] of [
      ['transactionId', transactionId],
      ['bankName', bankName],
      ['chequeNumber', chequeNumber],
      ['upiId', upiId],
      ['notes', notes],
    ] as const) {
      if (value !== undefined && value !== null && typeof value !== 'string') {
        return NextResponse.json(
          { error: await translateError('Invalid {field}', { field }) },
          { status: 400 }
        )
      }
    }

    // Check if invoice exists
    const invoice = await prisma.invoice.findUnique({
      where: { id, hospitalId },
    })

    if (!invoice) {
      return NextResponse.json(
        { error: await translateError('Invoice not found') },
        { status: 404 }
      )
    }

    // Check if invoice can accept payments
    if (invoice.status === 'CANCELLED' || invoice.status === 'REFUNDED') {
      return NextResponse.json(
        { error: await translateError('Cannot add payment to a cancelled or refunded invoice') },
        { status: 400 }
      )
    }

    if (invoice.status === 'PAID') {
      return NextResponse.json(
        { error: await translateError('Invoice is already fully paid') },
        { status: 400 }
      )
    }

    // Check if payment amount exceeds balance
    const currentBalance = Number(invoice.balanceAmount)
    if (numericAmount > currentBalance) {
      return NextResponse.json(
        {
          error: await translateError('Payment amount ({amount}) exceeds balance ({balance})', {
            amount: numericAmount,
            balance: currentBalance,
          }),
        },
        { status: 400 }
      )
    }

    // Generate payment number
    const paymentNo = await generatePaymentNo(prisma)

    // Create payment
    const payment = await prisma.payment.create({
      data: {
        hospitalId,
        paymentNo,
        invoiceId: id,
        amount: numericAmount,
        paymentMethod: normalizedMethod as PaymentMethod,
        paymentDate: parsedPaymentDate,
        status: 'COMPLETED',
        transactionId: transactionId ?? undefined,
        bankName: bankName ?? undefined,
        chequeNumber: chequeNumber ?? undefined,
        chequeDate: parsedChequeDate,
        upiId: upiId ?? undefined,
        notes: notes ?? undefined,
      },
    })

    // Update invoice amounts (compute in integer paise/cents to avoid float drift)
    const newPaidAmount =
      Math.round((Number(invoice.paidAmount) + numericAmount) * 100) / 100
    const newBalanceAmount = Math.max(
      0,
      Math.round((Number(invoice.totalAmount) - newPaidAmount) * 100) / 100
    )

    // Determine new invoice status
    let newStatus:
      'DRAFT' | 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED' | 'REFUNDED' =
      invoice.status
    if (newBalanceAmount <= 0) {
      newStatus = 'PAID'
    } else if (newPaidAmount > 0) {
      newStatus = 'PARTIALLY_PAID'
    }

    // Update the invoice status to PENDING if it's still DRAFT
    if (invoice.status === 'DRAFT') {
      newStatus = newBalanceAmount <= 0 ? 'PAID' : 'PARTIALLY_PAID'
    }

    await prisma.invoice.update({
      where: { id, hospitalId },
      data: {
        paidAmount: newPaidAmount,
        balanceAmount: newBalanceAmount,
        status: newStatus,
      },
    })

    // Return updated invoice with payment
    const updatedInvoice = await prisma.invoice.findUnique({
      where: { id, hospitalId },
      include: {
        patient: {
          select: {
            id: true,
            patientId: true,
            firstName: true,
            lastName: true,
          },
        },
        payments: {
          orderBy: {
            paymentDate: 'desc',
          },
        },
      },
    })

    return NextResponse.json(
      {
        payment,
        invoice: updatedInvoice,
      },
      { status: 201 }
    )
  } catch (error) {
    logger.error({ err: error }, 'Error recording payment:')
    return NextResponse.json(
      { error: await translateError('Failed to record payment') },
      { status: 500 }
    )
  }
}
