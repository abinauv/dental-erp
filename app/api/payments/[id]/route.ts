import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// GET - Get single payment details
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole()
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
    let body: { notes?: unknown; status?: unknown }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: await translateError('Invalid JSON') }, { status: 400 })
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: await translateError('Invalid JSON') }, { status: 400 })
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

    const { notes, status } = body

    // Payment status is managed exclusively by gateway-verified settlement
    // (lib/payment-gateways/settle.ts) and the refund flow. Never let a client
    // mark a pending payment completed and mutate invoice balances directly.
    if (status !== undefined) {
      if (existingPayment.status === 'COMPLETED' && status !== 'COMPLETED') {
        return NextResponse.json(
          {
            error: await translateError(
              'Cannot change status of a completed payment. Use refund instead.'
            ),
          },
          { status: 400 }
        )
      }
      return NextResponse.json(
        {
          error: await translateError(
            'Payment status can only be changed through verified payment settlement'
          ),
        },
        { status: 400 }
      )
    }

    if (notes === undefined) {
      return NextResponse.json(
        { error: await translateError('No valid fields to update') },
        { status: 400 }
      )
    }
    if (notes !== null && typeof notes !== 'string') {
      return NextResponse.json({ error: await translateError('Invalid notes') }, { status: 400 })
    }

    const payment = await prisma.payment.update({
      where: { id, hospitalId },
      data: { notes },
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

    // Only allow deleting pending or failed payments
    if (existingPayment.status === 'COMPLETED') {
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
