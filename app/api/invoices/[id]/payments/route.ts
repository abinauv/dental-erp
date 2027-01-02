import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { nextPaymentNo, retryTakenNumber } from '@/lib/payment-number'
import { PaymentMethod } from '@/lib/generated/prisma/enums'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// GET - Get payments for an invoice
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'])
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
    const body = await request.json()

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
    } = body

    // Validate required fields
    if (!amount || amount <= 0) {
      return NextResponse.json(
        { error: await translateError('Valid payment amount is required') },
        { status: 400 }
      )
    }

    if (!paymentMethod) {
      return NextResponse.json(
        { error: await translateError('Payment method is required') },
        { status: 400 }
      )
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
    if (amount > currentBalance) {
      return NextResponse.json(
        {
          error: await translateError('Payment amount ({amount}) exceeds balance ({balance})', {
            amount,
            balance: currentBalance,
          }),
        },
        { status: 400 }
      )
    }

    // Create payment, under the clinic's next number
    const payment = await retryTakenNumber(async () =>
      prisma.payment.create({
        data: {
          hospitalId,
          paymentNo: await nextPaymentNo(prisma, hospitalId),
          invoiceId: id,
          amount,
          paymentMethod: paymentMethod as PaymentMethod,
          paymentDate: new Date(paymentDate),
          status: 'COMPLETED',
          transactionId,
          bankName,
          chequeNumber,
          chequeDate: chequeDate ? new Date(chequeDate) : null,
          upiId,
          notes,
        },
      })
    )

    // Update invoice amounts
    const newPaidAmount = Number(invoice.paidAmount) + amount
    const newBalanceAmount = Number(invoice.totalAmount) - newPaidAmount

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
