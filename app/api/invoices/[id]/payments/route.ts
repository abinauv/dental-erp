import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { recordPayment, withInvoice } from '@/lib/invoice-payments'
import { moneyFrom } from '@/lib/money'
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
    const paid = moneyFrom(amount)
    if (!paid) {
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

    const result = await withInvoice(hospitalId, id, async (tx, invoice) => {
      // Check if invoice can accept payments
      if (invoice.status === 'CANCELLED' || invoice.status === 'REFUNDED') {
        return { error: 'Cannot add payment to a cancelled or refunded invoice' }
      }
      if (invoice.status === 'PAID') {
        return { error: 'Invoice is already fully paid' }
      }
      if (paid.gt(invoice.balanceAmount)) {
        return {
          error: 'Payment amount ({amount}) exceeds balance ({balance})',
          values: { amount: paid.toNumber(), balance: invoice.balanceAmount.toNumber() },
        }
      }
      return {
        payment: await recordPayment(tx, invoice, {
          amount: paid,
          paymentMethod: paymentMethod as PaymentMethod,
          paymentDate: new Date(paymentDate),
          transactionId,
          bankName,
          chequeNumber,
          chequeDate: chequeDate ? new Date(chequeDate) : null,
          upiId,
          notes,
        }),
      }
    })
    if (!result) {
      return NextResponse.json(
        { error: await translateError('Invoice not found') },
        { status: 404 }
      )
    }
    if (!result.payment) {
      return NextResponse.json(
        { error: await translateError(result.error, result.values) },
        { status: 400 }
      )
    }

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
        payment: result.payment,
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
