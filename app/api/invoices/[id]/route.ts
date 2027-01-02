import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { calculateInvoiceTotals } from '@/lib/billing-utils'
import { DiscountType, InvoiceStatus } from '@/lib/generated/prisma/enums'
import type { Prisma } from '@/lib/generated/prisma/client'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { invoiceProblem } from '@/lib/invoice-input'
import { withInvoice } from '@/lib/invoice-payments'
import { billsOwnTreatments } from '@/lib/invoice-treatments'

// GET - Get single invoice with full details
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    const invoice = await prisma.invoice.findUnique({
      where: { id, hospitalId },
      include: {
        patient: {
          select: {
            id: true,
            patientId: true,
            firstName: true,
            lastName: true,
            phone: true,
            email: true,
            address: true,
            city: true,
            state: true,
            pincode: true,
          },
        },
        items: {
          include: {
            treatment: {
              select: {
                id: true,
                treatmentNo: true,
                toothNumbers: true,
                procedure: {
                  select: {
                    id: true,
                    name: true,
                    code: true,
                    category: true,
                  },
                },
                doctor: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                  },
                },
              },
            },
          },
        },
        payments: {
          orderBy: {
            paymentDate: 'desc',
          },
        },
        insuranceClaim: true,
      },
    })

    if (!invoice) {
      return NextResponse.json(
        { error: await translateError('Invoice not found') },
        { status: 404 }
      )
    }

    return NextResponse.json(invoice)
  } catch (error) {
    logger.error({ err: error }, 'Error fetching invoice:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch invoice') },
      { status: 500 }
    )
  }
}

// PUT - Update invoice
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
        { error: await translateError("You don't have permission to update invoices") },
        { status: 403 }
      )
    }

    const { id } = await params
    const body = await request.json()

    // Check if invoice exists
    const existingInvoice = await prisma.invoice.findUnique({
      where: { id, hospitalId },
      include: {
        payments: true,
        patient: { select: { state: true } },
      },
    })

    if (!existingInvoice) {
      return NextResponse.json(
        { error: await translateError('Invoice not found') },
        { status: 404 }
      )
    }

    // Clinic country/region for the tax provider + place-of-supply split.
    const hospital = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { country: true, state: true },
    })

    // Don't allow editing paid or refunded invoices
    if (existingInvoice.status === 'PAID' || existingInvoice.status === 'REFUNDED') {
      return NextResponse.json(
        { error: await translateError('Cannot edit a paid or refunded invoice') },
        { status: 400 }
      )
    }

    // Don't allow editing if there are completed payments
    const completedPayments = existingInvoice.payments.filter((p) => p.status === 'COMPLETED')
    if (completedPayments.length > 0 && body.items) {
      return NextResponse.json(
        { error: await translateError('Cannot edit invoice items after payments have been made') },
        { status: 400 }
      )
    }

    const {
      items,
      discountType,
      discountValue,
      // Stored rates are Decimals: `+` on two of those joins their digits.
      cgstRate = Number(existingInvoice.cgstRate),
      sgstRate = Number(existingInvoice.sgstRate),
      dueDate,
      notes,
      termsAndConditions,
      status,
    } = body

    // What is stored counts only when the amounts are worked out again: a note or
    // a new status must not fail because of it.
    const problem = invoiceProblem(
      items
        ? {
            items,
            discountType: discountType ?? existingInvoice.discountType,
            discountValue: discountValue ?? Number(existingInvoice.discountValue),
            cgstRate,
            sgstRate,
          }
        : body
    )
    if (problem) {
      return NextResponse.json({ error: await translateError(problem) }, { status: 400 })
    }

    let updateData: any = {
      notes,
      termsAndConditions,
    }

    // Update due date if provided
    if (dueDate !== undefined) {
      updateData.dueDate = dueDate ? new Date(dueDate) : null
    }

    let newItems: Prisma.InvoiceItemCreateManyInput[] | null = null

    // Recalculate totals if items are being updated
    if (items && items.length > 0) {
      if (!(await billsOwnTreatments(hospitalId, existingInvoice.patientId, items))) {
        return NextResponse.json(
          { error: await translateError('Treatment not found') },
          { status: 404 }
        )
      }

      const calculatedTotals = calculateInvoiceTotals(
        items.map((item: any) => ({
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          taxable: item.taxable !== false,
        })),
        (discountType || existingInvoice.discountType) as DiscountType,
        Number(discountValue ?? existingInvoice.discountValue),
        Number(cgstRate),
        Number(sgstRate),
        {
          country: hospital?.country,
          placeOfSupply: existingInvoice.patient?.state ?? undefined,
          clinicRegion: hospital?.state ?? undefined,
        }
      )

      updateData = {
        ...updateData,
        subtotal: calculatedTotals.subtotal,
        discountType: discountType || existingInvoice.discountType,
        discountValue: discountValue !== undefined ? discountValue : existingInvoice.discountValue,
        discountAmount: calculatedTotals.discountAmount,
        taxableAmount: calculatedTotals.taxableAmount,
        cgstRate,
        cgstAmount: calculatedTotals.cgstAmount,
        sgstRate,
        sgstAmount: calculatedTotals.sgstAmount,
        taxComponents: calculatedTotals.taxComponents,
        taxAmount: calculatedTotals.taxAmount,
        totalAmount: calculatedTotals.totalAmount,
        balanceAmount: calculatedTotals.totalAmount - Number(existingInvoice.paidAmount),
      }

      newItems = items.map((item: any) => ({
        invoiceId: id,
        treatmentId: item.treatmentId || null,
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        amount: item.quantity * Number(item.unitPrice),
        taxable: item.taxable !== false,
      }))
    }

    // Update status if provided and valid
    if (status) {
      // Validate status transition
      // Paid, partly paid and refunded follow from the payments
      const validTransitions: Record<InvoiceStatus, InvoiceStatus[]> = {
        DRAFT: ['PENDING', 'CANCELLED'],
        PENDING: ['OVERDUE', 'CANCELLED'],
        PARTIALLY_PAID: ['OVERDUE', 'CANCELLED'],
        PAID: [],
        OVERDUE: ['CANCELLED'],
        CANCELLED: [],
        REFUNDED: [],
      }

      const allowedStatuses = validTransitions[existingInvoice.status]
      if (allowedStatuses && allowedStatuses.includes(status)) {
        updateData.status = status
      } else if (status !== existingInvoice.status) {
        return NextResponse.json(
          {
            error: await translateError('Cannot transition from {from} to {to}', {
              from: existingInvoice.status,
              to: status,
            }),
          },
          { status: 400 }
        )
      }
    }

    const invoice = await withInvoice(hospitalId, id, async (tx, current) => {
      // A payment that came in since the check above
      const moved =
        current.status !== existingInvoice.status ||
        !current.paidAmount.equals(existingInvoice.paidAmount)
      if (moved) return null
      if (newItems) {
        await tx.invoiceItem.deleteMany({ where: { invoiceId: id } })
        await tx.invoiceItem.createMany({ data: newItems })
      }
      return tx.invoice.update({
        where: { id, hospitalId },
        data: updateData,
        include: {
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
          items: {
            include: {
              treatment: {
                select: {
                  id: true,
                  treatmentNo: true,
                  procedure: {
                    select: {
                      name: true,
                      code: true,
                    },
                  },
                },
              },
            },
          },
          payments: {
            orderBy: {
              paymentDate: 'desc',
            },
          },
        },
      })
    })
    if (!invoice) {
      return NextResponse.json(
        { error: await translateError('This invoice was just changed. Please reload the page.') },
        { status: 409 }
      )
    }

    return NextResponse.json(invoice)
  } catch (error) {
    logger.error({ err: error }, 'Error updating invoice:')
    return NextResponse.json(
      { error: await translateError('Failed to update invoice') },
      { status: 500 }
    )
  }
}

// DELETE - Delete/Cancel invoice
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
        { error: await translateError("You don't have permission to delete invoices") },
        { status: 403 }
      )
    }

    const { id } = await params

    // Check if invoice exists
    const existingInvoice = await prisma.invoice.findUnique({
      where: { id, hospitalId },
      include: {
        payments: true,
      },
    })

    if (!existingInvoice) {
      return NextResponse.json(
        { error: await translateError('Invoice not found') },
        { status: 404 }
      )
    }

    // If there are any completed payments, don't delete - just cancel
    const completedPayments = existingInvoice.payments.filter((p) => p.status === 'COMPLETED')

    if (completedPayments.length > 0) {
      // Cancel instead of delete
      const invoice = await prisma.invoice.update({
        where: { id, hospitalId },
        data: { status: 'CANCELLED' },
      })
      return NextResponse.json({
        message: 'Invoice cancelled (has payment history)',
        invoice,
      })
    }

    // If no payments, we can delete the invoice
    // First delete related records
    await prisma.invoiceItem.deleteMany({
      where: { invoiceId: id },
    })

    await prisma.payment.deleteMany({
      where: { invoiceId: id },
    })

    // Delete the invoice
    await prisma.invoice.delete({
      where: { id },
    })

    return NextResponse.json({ message: 'Invoice deleted successfully' })
  } catch (error) {
    logger.error({ err: error }, 'Error deleting invoice:')
    return NextResponse.json(
      { error: await translateError('Failed to delete invoice') },
      { status: 500 }
    )
  }
}
