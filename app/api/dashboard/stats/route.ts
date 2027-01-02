import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import prisma from '@/lib/prisma'
import { startOfDay, endOfDay, startOfMonth, endOfMonth, subDays, subMonths } from 'date-fns'
import { logger } from '@/lib/logger'
import { ceilToUTCDay } from '@/lib/date-column'
import { translateError } from '@/lib/i18n/api-messages'
import { seesCharges } from '@/lib/patient-privacy'

// Helper function to convert BigInt to Number in query results
function convertBigIntToNumber(obj: any): any {
  if (obj === null || obj === undefined) return obj
  if (obj instanceof Date) return obj // Preserve Date objects
  if (typeof obj === 'bigint') return Number(obj)
  if (Array.isArray(obj)) return obj.map(convertBigIntToNumber)
  if (typeof obj === 'object') {
    const converted: any = {}
    for (const key in obj) {
      converted[key] = convertBigIntToNumber(obj[key])
    }
    return converted
  }
  return obj
}

// GET /api/dashboard/stats - Get dashboard statistics
//
// Money is for the roles with Billing or Reports. For the others it isn't even read:
// those fields are missing and `moneyAccess` says 'none'. A missing figure never means 0.
export async function GET(req: NextRequest) {
  const { error, user, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  const withMoney = seesCharges(user.role)

  try {
    const now = new Date()
    const todayStart = startOfDay(now)
    const todayEnd = endOfDay(now)
    const monthStart = startOfMonth(now)
    const monthEnd = endOfMonth(now)
    const last7DaysStart = subDays(now, 6)
    const last6MonthsStart = subMonths(monthStart, 5)
    const prevMonthStart = subMonths(monthStart, 1)
    const prevMonthEnd = subDays(monthStart, 1)

    // Fetch all statistics in parallel with error handling
    let results
    try {
      results = await Promise.all([
        // Patients: all of them, new this month, new last month.
        //
        // This and the payment totals below are one pass over an index that
        // holds all they need. The hint matters: MySQL underrates such an index
        // and would read every row instead. Should the index be missing, MySQL
        // ignores the hint.
        prisma.$queryRaw<{ total: unknown; thisMonth: unknown; prevMonth: unknown }[]>`
        SELECT /*+ INDEX(\`Patient\` \`Patient_hospitalId_isActive_createdAt_idx\`) */
          COUNT(*) as total,
          SUM(createdAt >= ${monthStart} AND createdAt <= ${monthEnd}) as thisMonth,
          SUM(createdAt >= ${prevMonthStart} AND createdAt <= ${prevMonthEnd}) as prevMonth
        FROM \`Patient\`
        WHERE hospitalId = ${hospitalId}
        AND isActive = true
      `,

        // Today's appointments
        prisma.appointment.count({
          where: {
            hospitalId,
            scheduledDate: {
              gte: todayStart,
              lte: todayEnd,
            },
          },
        }),

        // This month's appointments
        prisma.appointment.count({
          where: {
            hospitalId,
            scheduledDate: {
              gte: monthStart,
              lte: monthEnd,
            },
          },
        }),

        // Upcoming appointments: still booked, from tomorrow on. (Kept for API
        // callers; the dashboard's "pending" is pendingAppointmentsToday.)
        prisma.appointment.count({
          where: {
            hospitalId,
            status: { in: ['SCHEDULED', 'CONFIRMED'] },
            scheduledDate: {
              gte: ceilToUTCDay(now),
            },
          },
        }),

        // Completed appointments today
        prisma.appointment.count({
          where: {
            hospitalId,
            status: 'COMPLETED',
            scheduledDate: {
              gte: todayStart,
              lte: todayEnd,
            },
          },
        }),

        // Today's appointments not seen yet: booked, checked in or in the chair.
        // With the completed count, this is the subtitle under today's total.
        prisma.appointment.count({
          where: {
            hospitalId,
            status: { in: ['SCHEDULED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'] },
            scheduledDate: {
              gte: todayStart,
              lte: todayEnd,
            },
          },
        }),

        // Revenue: all time, this month, today, last month
        withMoney &&
          prisma.$queryRaw<
            { total: unknown; thisMonth: unknown; today: unknown; prevMonth: unknown }[]
          >`
        SELECT /*+ INDEX(\`Payment\` \`Payment_hospitalId_status_createdAt_amount_idx\`) */
          SUM(amount) as total,
          SUM(IF(createdAt >= ${monthStart} AND createdAt <= ${monthEnd}, amount, 0)) as thisMonth,
          SUM(IF(createdAt >= ${todayStart} AND createdAt <= ${todayEnd}, amount, 0)) as today,
          SUM(IF(createdAt >= ${prevMonthStart} AND createdAt <= ${prevMonthEnd}, amount, 0)) as prevMonth
        FROM \`Payment\`
        WHERE hospitalId = ${hospitalId}
        AND status = 'COMPLETED'
      `,

        // Pending payments
        withMoney &&
          prisma.invoice.aggregate({
            where: {
              hospitalId,
              status: { in: ['PENDING', 'PARTIALLY_PAID'] },
            },
            _sum: {
              totalAmount: true,
            },
          }),

        // Last 7 days revenue (daily breakdown)
        withMoney &&
          prisma.$queryRaw`
        SELECT /*+ INDEX(\`Payment\` \`Payment_hospitalId_status_createdAt_amount_idx\`) */
          DATE(createdAt) as date,
          CAST(COALESCE(SUM(amount), 0) AS DECIMAL(10,2)) as revenue
        FROM \`Payment\`
        WHERE createdAt >= ${last7DaysStart}
        AND status = 'COMPLETED'
        AND hospitalId = ${hospitalId}
        GROUP BY DATE(createdAt)
        ORDER BY date ASC
      `,

        // Last 6 months revenue (monthly breakdown)
        withMoney &&
          prisma.$queryRaw`
        SELECT /*+ INDEX(\`Payment\` \`Payment_hospitalId_status_createdAt_amount_idx\`) */
          DATE_FORMAT(createdAt, '%Y-%m') as month,
          CAST(COALESCE(SUM(amount), 0) AS DECIMAL(10,2)) as revenue
        FROM \`Payment\`
        WHERE createdAt >= ${last6MonthsStart}
        AND status = 'COMPLETED'
        AND hospitalId = ${hospitalId}
        GROUP BY DATE_FORMAT(createdAt, '%Y-%m')
        ORDER BY month ASC
      `,

        // Appointments by status
        prisma.appointment.groupBy({
          by: ['status'],
          _count: {
            status: true,
          },
          where: {
            hospitalId,
            scheduledDate: {
              gte: monthStart,
              lte: monthEnd,
            },
          },
        }),

        // Top 5 procedures this month
        prisma.$queryRaw`
        SELECT
          p.name,
          CAST(COUNT(*) AS UNSIGNED) as count,
          CAST(COALESCE(SUM(t.cost), 0) AS DECIMAL(10,2)) as revenue
        FROM \`Treatment\` t
        JOIN \`Procedure\` p ON t.procedureId = p.id
        WHERE t.createdAt >= ${monthStart}
        AND t.createdAt <= ${monthEnd}
        AND t.hospitalId = ${hospitalId}
        GROUP BY p.id, p.name
        ORDER BY count DESC
        LIMIT 5
      `,

        // Recent appointments (next 5)
        prisma.appointment.findMany({
          where: {
            hospitalId,
            scheduledDate: {
              gte: ceilToUTCDay(now),
            },
            status: { in: ['SCHEDULED', 'CONFIRMED'] },
          },
          include: {
            patient: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
            doctor: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
          orderBy: [{ scheduledDate: 'asc' }, { scheduledTime: 'asc' }],
          take: 5,
        }),

        // Low stock items (using raw query to compare fields)
        prisma.$queryRaw`
        SELECT
          id,
          name,
          CAST(currentStock AS SIGNED) as currentStock,
          CAST(minimumStock AS SIGNED) as minimumStock,
          unit
        FROM \`InventoryItem\`
        WHERE currentStock <= minimumStock
        AND minimumStock > 0
        AND isActive = true
        AND hospitalId = ${hospitalId}
        ORDER BY (minimumStock - currentStock) DESC
        LIMIT 10
      `,

        // Last month's appointments
        prisma.appointment.count({
          where: {
            hospitalId,
            scheduledDate: {
              gte: prevMonthStart,
              lte: prevMonthEnd,
            },
          },
        }),
      ])
    } catch (queryError: any) {
      logger.error(
        { message: queryError.message, stack: queryError.stack, code: queryError.code },
        'Database query error'
      )
      throw new Error(`Database query failed: ${queryError.message}`)
    }

    // Destructure results and convert BigInt values
    const [
      [patientCounts],
      todayAppointments,
      thisMonthAppointments,
      pendingAppointments,
      completedAppointmentsToday,
      pendingAppointmentsToday,
      revenueRows,
      pendingPayments,
      rawLast7DaysRevenue,
      rawLast6MonthsRevenue,
      appointmentsByStatus,
      rawTopProcedures,
      recentAppointments,
      rawLowStockItems,
      prevMonthAppointments,
    ] = results

    // SUM() over no rows is null.
    const totalPatients = Number(patientCounts?.total ?? 0)
    const newPatientsThisMonth = Number(patientCounts?.thisMonth ?? 0)
    const prevMonthPatients = Number(patientCounts?.prevMonth ?? 0)
    const [revenue] = revenueRows || []
    const thisMonthRevenue = Number(revenue?.thisMonth ?? 0)
    const prevMonthRevenue = Number(revenue?.prevMonth ?? 0)

    // Convert BigInt values from raw SQL queries
    const topProcedures = convertBigIntToNumber(rawTopProcedures).map(
      ({ revenue, ...procedure }: { revenue: number }) =>
        withMoney ? { ...procedure, revenue } : procedure
    )
    const lowStockItems = convertBigIntToNumber(rawLowStockItems)

    // Calculate growth percentages
    const revenueGrowth = prevMonthRevenue
      ? ((thisMonthRevenue - prevMonthRevenue) / prevMonthRevenue) * 100
      : 0

    const patientGrowth = prevMonthPatients
      ? ((newPatientsThisMonth - prevMonthPatients) / prevMonthPatients) * 100
      : 0

    const appointmentGrowth = prevMonthAppointments
      ? ((thisMonthAppointments - prevMonthAppointments) / prevMonthAppointments) * 100
      : 0

    // Format response
    const stats = {
      moneyAccess: withMoney ? 'full' : 'none',
      overview: {
        totalPatients,
        newPatientsThisMonth,
        patientGrowth: parseFloat(patientGrowth.toFixed(1)),
        todayAppointments,
        thisMonthAppointments,
        appointmentGrowth: parseFloat(appointmentGrowth.toFixed(1)),
        pendingAppointments,
        completedAppointmentsToday,
        pendingAppointmentsToday,
        ...(withMoney && {
          thisMonthRevenue,
          todayRevenue: Number(revenue?.today ?? 0),
          revenueGrowth: parseFloat(revenueGrowth.toFixed(1)),
          pendingPayments: Number((pendingPayments && pendingPayments._sum.totalAmount) || 0),
          totalRevenue: Number(revenue?.total ?? 0),
        }),
      },
      charts: {
        ...(withMoney && {
          last7DaysRevenue: convertBigIntToNumber(rawLast7DaysRevenue),
          last6MonthsRevenue: convertBigIntToNumber(rawLast6MonthsRevenue),
        }),
        appointmentsByStatus: appointmentsByStatus.map((item: any) => ({
          status: item.status,
          count: item._count.status,
        })),
        topProcedures,
      },
      recentActivity: {
        upcomingAppointments: recentAppointments.map((apt: any) => ({
          id: apt.id,
          patientName: `${apt.patient.firstName} ${apt.patient.lastName}`,
          doctorName: apt.doctor
            ? `Dr. ${apt.doctor.firstName} ${apt.doctor.lastName}`
            : 'Not assigned',
          // The date column holds only the day; the booked time is separate.
          date: apt.scheduledDate,
          time: apt.scheduledTime,
          type: apt.appointmentType,
          status: apt.status,
        })),
        lowStockItems,
      },
    }

    return NextResponse.json({
      success: true,
      data: stats,
    })
  } catch (error: any) {
    logger.error(
      { message: error.message, stack: error.stack, code: error.code, meta: error.meta },
      'Dashboard stats error details'
    )
    return NextResponse.json(
      {
        error: await translateError('Failed to fetch dashboard statistics'),
        details: process.env.NODE_ENV === 'development' ? error.message : undefined,
      },
      { status: 500 }
    )
  }
}
