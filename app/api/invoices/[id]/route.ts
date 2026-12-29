import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { calculateInvoiceTotals, gstConfig } from '@/lib/billing-utils'
import type { InvoiceStatus } from '@/lib/generated/prisma/enums'
import {
  isInvoiceStatus,
  validateDiscount,
  validateInvoiceItems,
} from '@/lib/invoice-validation'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// GET - Get single invoice with full details
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole()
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

    const { items, discountType, discountValue, dueDate, notes, termsAndConditions, status } =
      body

    let updateData: any = {
      notes,
      termsAndConditions,
    }

    // Update due date if provided
    if (dueDate !== undefined) {
      updateData.dueDate = dueDate ? new Date(dueDate) : null
    }

    // Tax rates are always server-derived; ignore any client-supplied rates.
    const cgstRate = gstConfig.cgstRate
    const sgstRate = gstConfig.sgstRate

    if (items !== undefined && !Array.isArray(items)) {
      return NextResponse.json(
        {
          error:
            'Invalid item data. Description, quantity (>0), and unit price (>=0) are required',
        },
        { status: 400 }
      )
    }

    // Recalculate totals if items are being updated
    if (items && items.length > 0) {
      const validatedItems = validateInvoiceItems(items)
      if (!validatedItems.ok) {
        return NextResponse.json({ error: validatedItems.error }, { status: 400 })
      }

      const nextDiscountType = discountType ?? existingInvoice.discountType ?? 'FIXED'
      const nextDiscountValue =
        discountValue !== undefined ? discountValue : Number(existingInvoice.discountValue ?? 0)
      const discount = validateDiscount(
        nextDiscountType,
        nextDiscountValue,
        validatedItems.subtotal
      )
      if (!discount.ok) {
        return NextResponse.json({ error: discount.error }, { status: 400 })
      }

      const calculatedTotals = calculateInvoiceTotals(
        validatedItems.items.map((item) => ({
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          taxable: item.taxable,
        })),
        discount.discountType,
        discount.discountValue,
        cgstRate,
        sgstRate,
        {
          country: hospital?.country,
          placeOfSupply: existingInvoice.patient?.state ?? undefined,
          clinicRegion: hospital?.state ?? undefined,
        }
      )

      updateData = {
        ...updateData,
        subtotal: calculatedTotals.subtotal,
        discountType: discount.discountType,
        discountValue: discount.discountValue,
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

      // Delete existing items and create new ones
      await prisma.invoiceItem.deleteMany({
        where: { invoiceId: id, hospitalId },
      })

      await prisma.invoiceItem.createMany({
        data: validatedItems.items.map((item) => ({
          hospitalId,
          invoiceId: id,
          treatmentId: item.treatmentId,
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          amount: item.quantity * item.unitPrice,
          taxable: item.taxable,
        })),
      })
    }

    // Update status if provided and valid. Paid/partially-paid/overdue/refunded
    // statuses are derived from verified payments or refunds, never set here.
    if (status !== undefined) {
      if (!isInvoiceStatus(status)) {
        return NextResponse.json(
          { error: await translateError('Invalid invoice status') },
          { status: 400 }
        )
      }
      if (status !== existingInvoice.status) {
        const clientTransitions: Partial<Record<InvoiceStatus, InvoiceStatus[]>> = {
          DRAFT: ['PENDING', 'CANCELLED'],
          PENDING: ['CANCELLED'],
          PARTIALLY_PAID: ['CANCELLED'],
          OVERDUE: ['CANCELLED'],
        }
        const allowedStatuses = clientTransitions[existingInvoice.status] ?? []
        if (!allowedStatuses.includes(status)) {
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
        updateData.status = status
      }
    }

    const invoice = await prisma.invoice.update({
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
      where: { invoiceId: id, hospitalId },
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
