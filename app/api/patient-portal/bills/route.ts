import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requirePatientAuth } from '@/lib/patient-auth'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { listLimit, listPage } from '@/lib/list-limit'
import { InvoiceStatus } from '@/lib/generated/prisma/enums'
import type { Prisma } from '@/lib/generated/prisma/client'
import { isPayable, SEEN_BY_PATIENT } from '@/lib/invoice-status'

/**
 * GET: The invoices the clinic has issued to the patient, with payment history.
 */
export async function GET(req: NextRequest) {
  const { error, patient } = await requirePatientAuth(req)
  if (error) return error

  try {
    const { searchParams } = new URL(req.url)
    const status = searchParams.get('status') || '' // all | PENDING | PAID etc.
    const page = listPage(searchParams)
    const limit = listLimit(searchParams, 10)
    const skip = (page - 1) * limit

    const where: Prisma.InvoiceWhereInput = {
      patientId: patient!.id,
      hospitalId: patient!.hospitalId,
      // Within what a patient sees, whatever status is asked for
      AND: SEEN_BY_PATIENT,
      ...(Object.hasOwn(InvoiceStatus, status) && { status: status as InvoiceStatus }),
    }

    const [invoices, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: {
          items: {
            select: {
              description: true,
              quantity: true,
              unitPrice: true,
              amount: true,
            },
          },
          payments: {
            // Money that arrived, or was given back: not a checkout that was left
            where: { status: { in: ['COMPLETED', 'REFUNDED'] } },
            select: {
              id: true,
              paymentNo: true,
              amount: true,
              paymentMethod: true,
              paymentDate: true,
              status: true,
              refundAmount: true,
            },
            orderBy: { paymentDate: 'desc' },
          },
          paymentLinks: {
            where: {
              usedAt: null,
              expiresAt: { gt: new Date() },
            },
            select: { token: true, amount: true, expiresAt: true },
            take: 1,
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.invoice.count({ where }),
    ])

    return NextResponse.json({
      // Nothing is due on a cancelled or refunded invoice, and it can't be paid
      invoices: invoices.map((invoice) =>
        isPayable(invoice.status) ? invoice : { ...invoice, balanceAmount: 0, paymentLinks: [] }
      ),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    })
  } catch (err: unknown) {
    logger.error({ err }, 'Patient bills error:')
    return NextResponse.json(
      { error: await translateError('Failed to load bills') },
      { status: 500 }
    )
  }
}
