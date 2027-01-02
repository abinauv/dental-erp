import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requirePatientAuth } from '@/lib/patient-auth'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { PAYABLE } from '@/lib/invoice-status'

/**
 * GET: Patient dashboard data — upcoming appointments, recent treatments, outstanding balance.
 */
export async function GET(req: NextRequest) {
  const { error, patient } = await requirePatientAuth(req)
  if (error) return error

  try {
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    const outstanding = {
      patientId: patient!.id,
      hospitalId: patient!.hospitalId,
      status: { in: PAYABLE },
    }

    const [upcomingAppointments, recentTreatments, outstandingInvoices, due, totalVisits] =
      await Promise.all([
        // Upcoming appointments
        prisma.appointment.findMany({
          where: {
            patientId: patient!.id,
            hospitalId: patient!.hospitalId,
            scheduledDate: { gte: today },
            status: { in: ['SCHEDULED', 'CONFIRMED'] },
          },
          include: {
            doctor: {
              select: { firstName: true, lastName: true, specialization: true },
            },
          },
          orderBy: { scheduledDate: 'asc' },
          take: 5,
        }),

        // Recent treatments
        prisma.treatment.findMany({
          where: {
            patientId: patient!.id,
            hospitalId: patient!.hospitalId,
          },
          include: {
            procedure: { select: { name: true, code: true } },
            doctor: { select: { firstName: true, lastName: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),

        // Outstanding invoices, the latest of them
        prisma.invoice.findMany({
          where: outstanding,
          select: {
            id: true,
            invoiceNo: true,
            totalAmount: true,
            paidAmount: true,
            balanceAmount: true,
            status: true,
            dueDate: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),

        // And what is due on all of them
        prisma.invoice.aggregate({
          where: outstanding,
          _sum: { balanceAmount: true },
          _count: true,
        }),

        // Total visits
        prisma.appointment.count({
          where: {
            patientId: patient!.id,
            hospitalId: patient!.hospitalId,
            status: 'COMPLETED',
          },
        }),
      ])

    return NextResponse.json({
      upcomingAppointments,
      recentTreatments,
      outstandingInvoices,
      stats: {
        totalVisits,
        upcomingCount: upcomingAppointments.length,
        totalOutstanding: Number(due._sum.balanceAmount ?? 0),
        outstandingCount: due._count,
      },
    })
  } catch (err: unknown) {
    logger.error({ err }, 'Patient dashboard error:')
    return NextResponse.json(
      { error: await translateError('Failed to load dashboard') },
      { status: 500 }
    )
  }
}
