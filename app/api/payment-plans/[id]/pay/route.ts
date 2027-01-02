import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import prisma from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { recordPayment, withInvoice } from '@/lib/invoice-payments'
import { Prisma } from '@/lib/generated/prisma/client'
import { moneyFrom } from '@/lib/money'

// POST /api/payment-plans/[id]/pay — Record payment for an installment
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    if (!['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'].includes(session.user.role)) {
      return NextResponse.json(
        { error: await translateError('Insufficient permissions') },
        { status: 403 }
      )
    }

    const { id } = await params
    const body = await req.json()
    const { scheduleId, amount, paymentMethod = 'CASH', transactionId, notes } = body

    if (!scheduleId) {
      return NextResponse.json(
        { error: await translateError('Schedule ID is required') },
        { status: 400 }
      )
    }

    const asked = amount == null ? null : moneyFrom(amount)
    if (amount != null && !asked) {
      return NextResponse.json(
        { error: await translateError('Valid payment amount is required') },
        { status: 400 }
      )
    }

    const plan = await prisma.paymentPlan.findFirst({
      where: { id, hospitalId, status: 'ACTIVE' },
      select: { invoiceId: true, interestRate: true },
    })

    if (!plan) {
      return NextResponse.json(
        { error: await translateError('Active payment plan not found') },
        { status: 404 }
      )
    }

    const result = await withInvoice(hospitalId, plan.invoiceId, async (tx, invoice) => {
      const schedule = await tx.paymentPlanSchedule.findFirst({
        where: { id: String(scheduleId), planId: id },
      })
      if (!schedule) return { status: 404, error: 'Installment not found' }
      if (schedule.status === 'PAID') {
        return { status: 400, error: 'This installment is already paid' }
      }
      if (schedule.status === 'WAIVED') {
        return { status: 400, error: 'This installment has been waived' }
      }
      if (invoice.status === 'CANCELLED' || invoice.status === 'REFUNDED') {
        return { status: 400, error: 'Cannot add payment to a cancelled or refunded invoice' }
      }

      // An installment can be paid in parts, and is paid when nothing is left of it
      const already = schedule.paidAmount ?? new Prisma.Decimal(0)
      const left = schedule.amount.minus(already)
      const paying = asked ?? left
      if (paying.gt(left)) {
        return {
          status: 400,
          error: 'Payment amount ({amount}) exceeds what is left of this installment ({left})',
          values: { amount: paying.toNumber(), left: left.toNumber() },
        }
      }
      // With interest, the installments add up to more than the invoice
      if (plan.interestRate.isZero() && paying.gt(invoice.balanceAmount)) {
        return {
          status: 400,
          error: 'Payment amount ({amount}) exceeds balance ({balance})',
          values: { amount: paying.toNumber(), balance: invoice.balanceAmount.toNumber() },
        }
      }

      const payment = await recordPayment(tx, invoice, {
        amount: paying,
        paymentMethod: paymentMethod as any,
        transactionId: transactionId || null,
        notes: notes || `Payment plan installment #${schedule.installmentNo}`,
      })

      const isPaid = paying.equals(left)
      await tx.paymentPlanSchedule.update({
        where: { id: schedule.id },
        data: {
          paidAmount: already.plus(paying),
          paymentId: payment.id,
          ...(isPaid && { status: 'PAID', paidDate: new Date() }),
        },
      })

      // What is still to be paid, and when
      const open = { planId: id, status: { in: ['PENDING' as const, 'OVERDUE' as const] } }
      const remainingInstallments = await tx.paymentPlanSchedule.count({ where: open })
      const next = await tx.paymentPlanSchedule.findFirst({
        where: open,
        orderBy: { dueDate: 'asc' },
      })
      await tx.paymentPlan.update({
        where: { id },
        data: next ? { nextDueDate: next.dueDate } : { status: 'COMPLETED', nextDueDate: null },
      })

      return { payment, paid: paying.toNumber(), remainingInstallments }
    })

    if (!result?.payment) {
      const {
        status,
        error: message,
        values,
      } = result ?? { status: 404, error: 'Invoice not found' }
      return NextResponse.json({ error: await translateError(message, values) }, { status })
    }

    return NextResponse.json({
      message: `Payment of ₹${result.paid.toLocaleString('en-IN')} recorded`,
      payment: result.payment,
      remainingInstallments: result.remainingInstallments,
    })
  } catch (err) {
    logger.error({ err }, 'Error recording installment payment:')
    return NextResponse.json(
      { error: await translateError('Failed to record payment') },
      { status: 500 }
    )
  }
}
