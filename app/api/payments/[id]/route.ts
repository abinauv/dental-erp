import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { changePaid, withInvoice } from '@/lib/invoice-payments'

// GET - Get single payment details
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    const payment = await prisma.payment.findUnique({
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
                phone: true,
                email: true,
              },
            },
          },
        },
      },
    })

    if (!payment) {
      return NextResponse.json(
        { error: await translateError('Payment not found') },
        { status: 404 }
      )
    }

    return NextResponse.json(payment)
  } catch (error) {
    logger.error({ err: error }, 'Error fetching payment:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch payment') },
      { status: 500 }
    )
  }
}

// PUT - Update payment (mainly for notes or processing refunds)
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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
        { error: await translateError("You don't have permission to update payments") },
        { status: 403 }
      )
    }

    const { id } = await params
    const body = await request.json()

    // Check if payment exists
    const existingPayment = await prisma.payment.findUnique({
      where: { id, hospitalId },
    })

    if (!existingPayment) {
      return NextResponse.json(
        { error: await translateError('Payment not found') },
        { status: 404 }
      )
    }

    const { notes, status } = body

    let updateData: any = {}

    // Allow updating notes
    if (notes !== undefined) {
      updateData.notes = notes
    }

    // Handle status changes (mainly for pending payments)
    const changeStatus = status && status !== existingPayment.status
    if (changeStatus) {
      if (existingPayment.status === 'COMPLETED') {
        return NextResponse.json(
          {
            error: await translateError(
              'Cannot change status of a completed payment. Use refund instead.'
            ),
          },
          { status: 400 }
        )
      }
      if (
        existingPayment.status !== 'PENDING' ||
        !['COMPLETED', 'CANCELLED', 'FAILED'].includes(status)
      ) {
        return NextResponse.json(
          {
            error: await translateError('Cannot change payment status from {from} to {to}', {
              from: existingPayment.status,
              to: status,
            }),
          },
          { status: 400 }
        )
      }
      updateData.status = status
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json(
        { error: await translateError('No valid fields to update') },
        { status: 400 }
      )
    }

    // The payment and its invoice change together, and a payment completes once:
    // by hand here, or by the gateway.
    const payment = await withInvoice(
      hospitalId,
      existingPayment.invoiceId,
      async (tx, invoice) => {
        if (changeStatus) {
          const current = await tx.payment.findUniqueOrThrow({ where: { id } })
          if (current.status !== 'PENDING') return null
          if (status === 'COMPLETED') await changePaid(tx, invoice, current.amount)
        }
        return tx.payment.update({
          where: { id, hospitalId },
          data: updateData,
          include: {
            invoice: {
              select: {
                id: true,
                invoiceNo: true,
                totalAmount: true,
                paidAmount: true,
                balanceAmount: true,
                status: true,
              },
            },
          },
        })
      }
    )
    if (!payment) {
      return NextResponse.json(
        { error: await translateError('This payment was just changed. Please reload the page.') },
        { status: 409 }
      )
    }

    return NextResponse.json(payment)
  } catch (error) {
    logger.error({ err: error }, 'Error updating payment:')
    return NextResponse.json(
      { error: await translateError('Failed to update payment') },
      { status: 500 }
    )
  }
}

// DELETE - Delete a pending payment
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    // Check if user has permission
    if (!['ADMIN'].includes(session.user.role)) {
      return NextResponse.json(
        { error: await translateError("You don't have permission to delete payments") },
        { status: 403 }
      )
    }

    const { id } = await params

    // Check if payment exists
    const existingPayment = await prisma.payment.findUnique({
      where: { id, hospitalId },
    })

    if (!existingPayment) {
      return NextResponse.json(
        { error: await translateError('Payment not found') },
        { status: 404 }
      )
    }

    // Only allow deleting pending or failed payments: a refund is part of the
    // books too
    if (existingPayment.status === 'COMPLETED' || existingPayment.status === 'REFUNDED') {
      return NextResponse.json(
        { error: await translateError('Cannot delete a completed payment. Use refund instead.') },
        { status: 400 }
      )
    }

    // Delete the payment
    await prisma.payment.delete({
      where: { id },
    })

    return NextResponse.json({ message: 'Payment deleted successfully' })
  } catch (error) {
    logger.error({ err: error }, 'Error deleting payment:')
    return NextResponse.json(
      { error: await translateError('Failed to delete payment') },
      { status: 500 }
    )
  }
}
