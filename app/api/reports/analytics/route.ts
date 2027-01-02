import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'
import { Prisma } from '@/lib/generated/prisma/client'
import { logger } from '@/lib/logger'
import {
  startOfDay,
  endOfDay,
  addMonths,
  subDays,
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  startOfQuarter,
  endOfQuarter,
  startOfYear,
  endOfYear,
  subMonths,
  subQuarters,
  subYears,
  differenceInDays,
} from 'date-fns'
import { translateError } from '@/lib/i18n/api-messages'

// Helper function to get date range from preset
function getDateRange(preset: string): { from: Date; to: Date } {
  const now = new Date()

  switch (preset) {
    case 'today':
      return { from: startOfDay(now), to: endOfDay(now) }
    case 'yesterday':
      return { from: startOfDay(subDays(now, 1)), to: endOfDay(subDays(now, 1)) }
    case 'this_week':
      return {
        from: startOfWeek(now, { weekStartsOn: 1 }),
        to: endOfWeek(now, { weekStartsOn: 1 }),
      }
    case 'last_week':
      return {
        from: startOfWeek(subDays(now, 7), { weekStartsOn: 1 }),
        to: endOfWeek(subDays(now, 7), { weekStartsOn: 1 }),
      }
    case 'this_month':
      return { from: startOfMonth(now), to: endOfMonth(now) }
    case 'last_month':
      return { from: startOfMonth(subMonths(now, 1)), to: endOfMonth(subMonths(now, 1)) }
    case 'this_quarter':
      return { from: startOfQuarter(now), to: endOfQuarter(now) }
    case 'last_quarter':
      return { from: startOfQuarter(subQuarters(now, 1)), to: endOfQuarter(subQuarters(now, 1)) }
    case 'this_year':
      return { from: startOfYear(now), to: endOfYear(now) }
    case 'last_year':
      return { from: startOfYear(subYears(now, 1)), to: endOfYear(subYears(now, 1)) }
    default:
      return { from: startOfMonth(now), to: endOfMonth(now) }
  }
}

// The figures are added up by MySQL. Loading a year of records to add them up
// here took seconds, and kept the server from answering anyone else.

// Patient Analytics
async function getPatientAnalytics(dateFrom: Date, dateTo: Date, hospitalId: string) {
  const [patientsInRange, [visitors]] = await Promise.all([
    // Get total patients in the date range
    prisma.patient.findMany({
      where: {
        hospitalId,
        createdAt: {
          gte: dateFrom,
          lte: dateTo,
        },
        isActive: true,
      },
      select: {
        gender: true,
        dateOfBirth: true,
        referredBy: true,
      },
    }),

    // Patients with an appointment booked in the range, and how many of them
    // had more than one by its end
    prisma.$queryRaw<{ patients: unknown; returning: unknown }[]>`
      SELECT COUNT(*) as patients, SUM(appointments > 1) as \`returning\`
      FROM (
        SELECT COUNT(*) as appointments
        FROM \`Appointment\`
        WHERE hospitalId = ${hospitalId}
        AND createdAt <= ${dateTo}
        GROUP BY patientId
        HAVING SUM(createdAt >= ${dateFrom}) > 0
      ) as visitors`,
  ])

  const returningPatients = Number(visitors?.returning ?? 0)
  const newPatients = patientsInRange.length
  const totalPatients = Math.max(newPatients, Number(visitors?.patients ?? 0))

  // Calculate demographics
  const demographics = {
    male: patientsInRange.filter((p) => p.gender === 'MALE').length,
    female: patientsInRange.filter((p) => p.gender === 'FEMALE').length,
    other: patientsInRange.filter((p) => p.gender === 'OTHER').length,
  }

  // Calculate age groups
  const getAgeGroup = (dob: Date | null) => {
    if (!dob) return 'Unknown'
    const age = differenceInDays(new Date(), dob) / 365
    if (age < 18) return '0-17'
    if (age < 30) return '18-29'
    if (age < 45) return '30-44'
    if (age < 60) return '45-59'
    return '60+'
  }

  const ageGroupCounts = patientsInRange.reduce(
    (acc, p) => {
      const group = getAgeGroup(p.dateOfBirth)
      acc[group] = (acc[group] || 0) + 1
      return acc
    },
    {} as Record<string, number>
  )

  const ageGroups = Object.entries(ageGroupCounts).map(([label, count]) => ({
    label,
    count,
  }))

  // Calculate acquisition sources
  const sourceCounts = patientsInRange.reduce(
    (acc, p) => {
      const source = p.referredBy || 'Direct Walk-in'
      acc[source] = (acc[source] || 0) + 1
      return acc
    },
    {} as Record<string, number>
  )

  const acquisitionSources = Object.entries(sourceCounts).map(([source, count]) => ({
    source,
    count,
    percentage: totalPatients > 0 ? (count / totalPatients) * 100 : 0,
  }))

  // Calculate retention rate
  const retentionRate = totalPatients > 0 ? (returningPatients / totalPatients) * 100 : 0

  return {
    newPatients,
    returningPatients,
    totalPatients,
    retentionRate,
    demographics,
    ageGroups,
    acquisitionSources,
  }
}

// Clinical Analytics
async function getClinicalAnalytics(dateFrom: Date, dateTo: Date, hospitalId: string) {
  const [groups, [duration]] = await Promise.all([
    prisma.treatment.groupBy({
      by: ['procedureId', 'status'],
      where: {
        hospitalId,
        createdAt: {
          gte: dateFrom,
          lte: dateTo,
        },
      },
      _count: true,
    }),

    // Average treatment duration, where both times were recorded
    prisma.$queryRaw<{ minutes: unknown }[]>`
      SELECT AVG(TIMESTAMPDIFF(MICROSECOND, startTime, endTime)) / 60000000 as minutes
      FROM \`Treatment\`
      WHERE hospitalId = ${hospitalId}
      AND createdAt >= ${dateFrom}
      AND createdAt <= ${dateTo}`,
  ])
  const procedures = await prisma.procedure.findMany({
    where: { id: { in: [...new Set(groups.map((group) => group.procedureId))] } },
    select: { id: true, name: true, code: true, category: true },
  })

  const count = (list: typeof groups) => list.reduce((sum, group) => sum + group._count, 0)
  const withStatus = (status: string) => groups.filter((group) => group.status === status)

  const totalTreatments = count(groups)
  const completedTreatments = count(withStatus('COMPLETED'))
  const inProgressTreatments = count(withStatus('IN_PROGRESS'))
  const completionRate = totalTreatments > 0 ? (completedTreatments / totalTreatments) * 100 : 0
  const avgTreatmentDuration = Number(duration?.minutes ?? 0)

  // Get common procedures
  const byProcedure = procedures
    .map((procedure) => {
      const own = groups.filter((group) => group.procedureId === procedure.id)
      return {
        procedureId: procedure.id,
        name: procedure.name,
        code: procedure.code,
        category: procedure.category,
        count: count(own),
        completed: count(own.filter((group) => group.status === 'COMPLETED')),
      }
    })
    .sort((a, b) => b.count - a.count)

  const commonProcedures = byProcedure.slice(0, 10).map(({ category: _category, ...p }) => ({
    ...p,
    successRate: p.count > 0 ? (p.completed / p.count) * 100 : 0,
  }))

  // Procedures by category
  const categoryCounts = byProcedure.reduce(
    (acc, p) => {
      acc[p.category] = (acc[p.category] || 0) + p.count
      return acc
    },
    {} as Record<string, number>
  )

  const proceduresByCategory = Object.entries(categoryCounts).map(([category, count]) => ({
    category,
    count,
    percentage: totalTreatments > 0 ? (count / totalTreatments) * 100 : 0,
  }))

  return {
    totalTreatments,
    completedTreatments,
    inProgressTreatments,
    completionRate,
    avgTreatmentDuration: Math.round(avgTreatmentDuration),
    commonProcedures,
    proceduresByCategory,
  }
}

// Financial Analytics
async function getFinancialAnalytics(dateFrom: Date, dateTo: Date, hospitalId: string) {
  // The months in the range, as the server's calendar has them. A record's month
  // is the number of these starts it lies on or after.
  const starts: Date[] = []
  for (let m = startOfMonth(addMonths(dateFrom, 1)); m <= dateTo; m = addMonths(m, 1)) {
    starts.push(m)
  }
  const month =
    starts.length > 0
      ? Prisma.join(
          starts.map((start) => Prisma.sql`(createdAt >= ${start})`),
          ' + '
        )
      : Prisma.sql`0`

  const [invoices, purchases, payments] = await Promise.all([
    prisma.$queryRaw<Record<'month' | 'total' | 'paid' | 'balance' | 'count', unknown>[]>`
      SELECT
        ${month} as month,
        SUM(totalAmount) as total,
        SUM(paidAmount) as paid,
        SUM(balanceAmount) as balance,
        COUNT(*) as count
      FROM \`Invoice\`
      WHERE hospitalId = ${hospitalId}
      AND status <> 'CANCELLED'
      AND createdAt >= ${dateFrom}
      AND createdAt <= ${dateTo}
      GROUP BY month`,

    // Get expenses from inventory purchases
    prisma.$queryRaw<Record<'month' | 'total', unknown>[]>`
      SELECT ${month} as month, SUM(totalPrice) as total
      FROM \`StockTransaction\`
      WHERE hospitalId = ${hospitalId}
      AND type = 'PURCHASE'
      AND createdAt >= ${dateFrom}
      AND createdAt <= ${dateTo}
      GROUP BY month`,

    // Payment method breakdown
    prisma.payment.groupBy({
      by: ['paymentMethod'],
      where: {
        hospitalId,
        paymentDate: {
          gte: dateFrom,
          lte: dateTo,
        },
        status: 'COMPLETED',
      },
      _sum: { amount: true },
    }),
  ])

  const sum = (values: unknown[]) =>
    Math.round(values.reduce<number>((total, value) => total + Number(value ?? 0), 0) * 100) / 100

  const totalRevenue = sum(invoices.map((row) => row.total))
  const totalPaid = sum(invoices.map((row) => row.paid))
  const outstandingAmount = sum(invoices.map((row) => row.balance))
  const invoiceCount = sum(invoices.map((row) => row.count))
  const totalExpenses = sum(purchases.map((row) => row.total))

  const profitMargin = totalRevenue > 0 ? ((totalRevenue - totalExpenses) / totalRevenue) * 100 : 0
  const avgBillValue = invoiceCount > 0 ? totalRevenue / invoiceCount : 0
  const collectionEfficiency = totalRevenue > 0 ? (totalPaid / totalRevenue) * 100 : 0

  // Revenue by month (for trend), leaving out months without any record
  const revenueByMonth = [dateFrom, ...starts].flatMap((start, n) => {
    const invoiced = invoices.find((row) => Number(row.month) === n)
    const purchased = purchases.find((row) => Number(row.month) === n)
    if (!invoiced && !purchased) return []
    const revenue = Number(invoiced?.total ?? 0)
    const expenses = Number(purchased?.total ?? 0)
    return {
      month: start.toLocaleString('default', { month: 'short', year: '2-digit' }),
      revenue,
      expenses,
      profit: sum([revenue, -expenses]),
    }
  })

  const totalPayments = sum(payments.map((row) => row._sum.amount))

  const paymentMethodBreakdown = payments.map((row) => {
    const amount = Number(row._sum.amount ?? 0)
    return {
      method: row.paymentMethod,
      amount,
      percentage: totalPayments > 0 ? (amount / totalPayments) * 100 : 0,
    }
  })

  return {
    totalRevenue,
    totalExpenses,
    profitMargin,
    avgBillValue,
    collectionEfficiency,
    revenueByMonth,
    paymentMethodBreakdown,
    outstandingAmount,
  }
}

// Operational Analytics
async function getOperationalAnalytics(dateFrom: Date, dateTo: Date, hospitalId: string) {
  const createdAt = { gte: dateFrom, lte: dateTo }
  const [appointments, treatments, stockUsed, stock, lowStockItems] = await Promise.all([
    prisma.appointment.groupBy({
      by: ['doctorId', 'status'],
      where: { hospitalId, scheduledDate: { gte: dateFrom, lte: dateTo } },
      // waitTime counts only the appointments that have one.
      _count: { _all: true, waitTime: true },
      _sum: { waitTime: true },
    }),
    prisma.treatment.groupBy({
      by: ['doctorId', 'status'],
      where: { hospitalId, createdAt },
      _count: true,
      _sum: { cost: true },
    }),
    prisma.stockTransaction.aggregate({
      where: { hospitalId, createdAt, type: { in: ['SALE', 'CONSUMPTION'] } },
      _sum: { quantity: true },
    }),
    prisma.inventoryItem.aggregate({
      where: { hospitalId },
      _sum: { currentStock: true },
    }),
    // Low stock items
    prisma.inventoryItem.count({
      where: {
        hospitalId,
        currentStock: {
          lte: prisma.inventoryItem.fields.reorderLevel,
        },
        isActive: true,
      },
    }),
  ])
  const staff = await prisma.staff.findMany({
    where: { id: { in: [...new Set(appointments.map((group) => group.doctorId))] } },
    select: { id: true, firstName: true, lastName: true, user: { select: { role: true } } },
  })

  const count = (list: typeof appointments) => list.reduce((n, group) => n + group._count._all, 0)
  const withStatus = (status: string) => count(appointments.filter((g) => g.status === status))

  const totalAppointments = count(appointments)
  const completedAppointments = withStatus('COMPLETED')
  const cancelledAppointments = withStatus('CANCELLED')
  const noShowCount = withStatus('NO_SHOW')
  const noShowRate = totalAppointments > 0 ? (noShowCount / totalAppointments) * 100 : 0
  const appointmentUtilization =
    totalAppointments > 0 ? (completedAppointments / totalAppointments) * 100 : 0

  // Calculate average wait time
  const waits = appointments.reduce((n, group) => n + group._count.waitTime, 0)
  const waited = appointments.reduce((n, group) => n + (group._sum.waitTime ?? 0), 0)
  const avgWaitTime = waits > 0 ? waited / waits : 0

  // Staff productivity: whoever had appointments, busiest first
  const staffProductivity = staff
    .map((person) => {
      const treated = treatments.filter((group) => group.doctorId === person.id)
      const revenue = treated.reduce((sum, group) => sum + Number(group._sum.cost ?? 0), 0)
      return {
        staffId: person.id,
        name: `${person.firstName} ${person.lastName}`,
        role: person.user.role,
        appointmentsHandled: count(appointments.filter((group) => group.doctorId === person.id)),
        treatmentsCompleted: treated
          .filter((group) => group.status === 'COMPLETED')
          .reduce((n, group) => n + group._count, 0),
        revenue: Math.round(revenue * 100) / 100,
      }
    })
    .sort((a, b) => b.appointmentsHandled - a.appointmentsHandled)

  // Inventory turnover (simplified)
  const inStock = stock._sum.currentStock ?? 0
  const inventoryTurnover = inStock > 0 ? (stockUsed._sum.quantity ?? 0) / inStock : 0

  return {
    totalAppointments,
    completedAppointments,
    cancelledAppointments,
    noShowCount,
    noShowRate,
    appointmentUtilization,
    avgWaitTime: Math.round(avgWaitTime),
    staffProductivity,
    inventoryTurnover,
    lowStockItems,
  }
}

export async function GET(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'ACCOUNTANT', 'DOCTOR'])

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type') || 'patient'
    const preset = searchParams.get('preset') || 'this_month'
    const dateFromParam = searchParams.get('dateFrom')
    const dateToParam = searchParams.get('dateTo')

    let dateFrom: Date
    let dateTo: Date

    if (dateFromParam && dateToParam) {
      dateFrom = new Date(dateFromParam)
      dateTo = new Date(dateToParam)
    } else {
      const range = getDateRange(preset)
      dateFrom = range.from
      dateTo = range.to
    }

    let data

    switch (type) {
      case 'patient':
        data = await getPatientAnalytics(dateFrom, dateTo, hospitalId)
        break
      case 'clinical':
        data = await getClinicalAnalytics(dateFrom, dateTo, hospitalId)
        break
      case 'financial':
        data = await getFinancialAnalytics(dateFrom, dateTo, hospitalId)
        break
      case 'operational':
        data = await getOperationalAnalytics(dateFrom, dateTo, hospitalId)
        break
      default:
        return NextResponse.json(
          { error: await translateError('Invalid analytics type') },
          { status: 400 }
        )
    }

    return NextResponse.json(data)
  } catch (error) {
    logger.error({ err: error }, 'Analytics API error:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch analytics data') },
      { status: 500 }
    )
  }
}
