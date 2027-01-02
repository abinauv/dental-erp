import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { numberMatches, patientMatches } from '@/lib/record-search'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { generateInvoiceNo, calculateInvoiceTotals, gstConfig } from '@/lib/billing-utils'
import { DiscountType, InvoiceStatus, Prisma } from '@/lib/generated/prisma/client'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { invoiceProblem } from '@/lib/invoice-input'
import { retryTakenNumber } from '@/lib/payment-number'
import { billsOwnTreatments } from '@/lib/invoice-treatments'
import { listLimit } from '@/lib/list-limit'

// GET - List invoices with filters
export async function GET(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { searchParams } = new URL(request.url)
    const page = parseInt(searchParams.get('page') || '1')
    const limit = listLimit(searchParams, 10)
    const search = searchParams.get('search') || ''
    const status = searchParams.get('status') || ''
    const patientId = searchParams.get('patientId') || ''
    const dateFrom = searchParams.get('dateFrom') || ''
    const dateTo = searchParams.get('dateTo') || ''
    const paymentMethod = searchParams.get('paymentMethod') || ''
    const overdue = searchParams.get('overdue') === 'true'

    const skip = (page - 1) * limit

    // Build where clause
    const where: any = { hospitalId }

    if (search) {
      where.OR = await Promise.all([
        numberMatches('Invoice', hospitalId, search),
        patientMatches(hospitalId, search, ['firstName', 'lastName', 'patientId', 'phone']),
      ])
    }

    if (status) {
      where.status = status
    }

    if (patientId) {
      where.patientId = patientId
    }

    if (dateFrom || dateTo) {
      where.createdAt = {}
      if (dateFrom) {
        where.createdAt.gte = new Date(dateFrom)
      }
      if (dateTo) {
        const endDate = new Date(dateTo)
        endDate.setHours(23, 59, 59, 999)
        where.createdAt.lte = endDate
      }
    }

    if (overdue) {
      const today = new Date()
      today.setHours(0, 0, 0, 0)
      where.dueDate = { lt: today }
      where.status = { in: ['PENDING', 'PARTIALLY_PAID'] }
    }

    // If filtering by payment method, we need to join with payments
    if (paymentMethod) {
      where.payments = {
        some: {
          paymentMethod: paymentMethod,
        },
      }
    }

    const [invoices, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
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
            select: {
              id: true,
              paymentNo: true,
              amount: true,
              paymentMethod: true,
              paymentDate: true,
              status: true,
            },
            orderBy: {
              paymentDate: 'desc',
            },
          },
          insuranceClaim: {
            select: {
              id: true,
              claimNumber: true,
              status: true,
              approvedAmount: true,
            },
          },
        },
        orderBy: {
          createdAt: 'desc',
        },
        skip,
        take: limit,
      }),
      prisma.invoice.count({ where }),
    ])

    return NextResponse.json({
      // Every payment and item is listed, so count those: as a `_count`, MySQL
      // would first count the payments and items of all invoices there are.
      invoices: invoices.map((invoice) => ({
        ...invoice,
        _count: { payments: invoice.payments.length, items: invoice.items.length },
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    })
  } catch (error) {
    logger.error({ err: error }, 'Error fetching invoices:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch invoices') },
      { status: 500 }
    )
  }
}

// POST - Create new invoice
export async function POST(request: NextRequest) {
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
        { error: await translateError("You don't have permission to create invoices") },
        { status: 403 }
      )
    }

    const body = await request.json()
    const {
      patientId,
      items,
      discountType = 'FIXED',
      discountValue = 0,
      cgstRate = gstConfig.cgstRate,
      sgstRate = gstConfig.sgstRate,
      dueDate,
      notes,
      termsAndConditions,
      paymentTermDays = 0,
      status = 'DRAFT',
    } = body

    // Validate required fields
    if (!patientId) {
      return NextResponse.json(
        { error: await translateError('Patient is required') },
        { status: 400 }
      )
    }

    if (!items || items.length === 0) {
      return NextResponse.json(
        { error: await translateError('At least one item is required') },
        { status: 400 }
      )
    }

    // Check if patient exists
    const patient = await prisma.patient.findUnique({
      where: { id: patientId, hospitalId },
    })
    if (!patient) {
      return NextResponse.json(
        { error: await translateError('Patient not found') },
        { status: 404 }
      )
    }

    // Tax provider is driven by the clinic's country; place-of-supply (the
    // patient's region vs the clinic's) decides India's intra/inter-state split.
    const hospital = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { country: true, state: true },
    })

    const problem = invoiceProblem({ items, discountType, discountValue, cgstRate, sgstRate })
    if (problem) {
      return NextResponse.json({ error: await translateError(problem) }, { status: 400 })
    }

    // Paid, overdue or cancelled is what an invoice becomes, not what it starts as
    if (status !== 'DRAFT' && status !== 'PENDING') {
      return NextResponse.json(
        { error: await translateError('A new invoice is either a draft or pending') },
        { status: 400 }
      )
    }

    if (!(await billsOwnTreatments(hospitalId, patientId, items))) {
      return NextResponse.json(
        { error: await translateError('Treatment not found') },
        { status: 404 }
      )
    }

    // Calculate totals
    const calculatedTotals = calculateInvoiceTotals(
      items.map((item: any) => ({
        quantity: item.quantity,
        unitPrice: Number(item.unitPrice),
        taxable: item.taxable !== false,
      })),
      discountType as DiscountType,
      Number(discountValue),
      Number(cgstRate),
      Number(sgstRate),
      {
        country: hospital?.country,
        placeOfSupply: patient.state ?? undefined,
        clinicRegion: hospital?.state ?? undefined,
      }
    )

    // Calculate due date
    const invoiceDate = new Date()
    let calculatedDueDate: Date | null = null
    if (dueDate) {
      calculatedDueDate = new Date(dueDate)
    } else if (paymentTermDays > 0) {
      calculatedDueDate = new Date(invoiceDate)
      calculatedDueDate.setDate(calculatedDueDate.getDate() + paymentTermDays)
    }

    // Create invoice with items, under the clinic's next number
    const invoice = await retryTakenNumber(async () =>
      prisma.invoice.create({
        data: {
          hospitalId,
          invoiceNo: await generateInvoiceNo(prisma, hospitalId),
          patientId,
          dueDate: calculatedDueDate,
          subtotal: calculatedTotals.subtotal,
          discountType: discountType as DiscountType,
          discountValue,
          discountAmount: calculatedTotals.discountAmount,
          taxableAmount: calculatedTotals.taxableAmount,
          cgstRate,
          cgstAmount: calculatedTotals.cgstAmount,
          sgstRate,
          sgstAmount: calculatedTotals.sgstAmount,
          taxComponents: calculatedTotals.taxComponents as unknown as Prisma.InputJsonValue,
          taxAmount: calculatedTotals.taxAmount,
          totalAmount: calculatedTotals.totalAmount,
          paidAmount: 0,
          balanceAmount: calculatedTotals.totalAmount,
          status: status as InvoiceStatus,
          notes,
          termsAndConditions,
          items: {
            create: items.map((item: any) => ({
              treatmentId: item.treatmentId || null,
              description: item.description,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              amount: item.quantity * Number(item.unitPrice),
              taxable: item.taxable !== false,
            })),
          },
        },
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
        },
      })
    )

    return NextResponse.json(invoice, { status: 201 })
  } catch (error) {
    logger.error({ err: error }, 'Error creating invoice:')
    return NextResponse.json(
      { error: await translateError('Failed to create invoice') },
      { status: 500 }
    )
  }
}
