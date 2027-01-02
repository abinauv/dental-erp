import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { getDateRangeFromPreset } from '@/lib/billing-utils'
import { Prisma } from '@/lib/generated/prisma/client'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// The reports are added up by MySQL. Loading a year of payments or treatments to
// add them up here took seconds, and kept the server from answering anyone else.

// GET - Generate billing reports
//
// ?details=false leaves out the records behind the figures (the invoices of
// `outstanding`, each day's payments of `daily_collection`).
export async function GET(request: NextRequest) {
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
        { error: await translateError("You don't have permission to view reports") },
        { status: 403 }
      )
    }

    const { searchParams } = new URL(request.url)
    const reportType = searchParams.get('type') || 'summary'
    const preset = searchParams.get('preset') || 'this_month'
    const dateFrom = searchParams.get('dateFrom')
    const dateTo = searchParams.get('dateTo')
    const details = searchParams.get('details') !== 'false'

    // Determine date range
    let startDate: Date
    let endDate: Date

    if (dateFrom && dateTo) {
      startDate = new Date(dateFrom)
      endDate = new Date(dateTo)
      endDate.setHours(23, 59, 59, 999)
    } else {
      const range = getDateRangeFromPreset(preset)
      startDate = range.startDate
      endDate = range.endDate
    }

    switch (reportType) {
      case 'summary':
        return await getSummaryReport(startDate, endDate, hospitalId)
      case 'revenue':
        return await getRevenueReport(startDate, endDate, hospitalId)
      case 'payments':
        return await getPaymentsReport(startDate, endDate, hospitalId)
      case 'outstanding':
        return details
          ? await getOutstandingReport(hospitalId)
          : await getOutstandingTotals(hospitalId)
      case 'procedure_revenue':
        return await getProcedureRevenueReport(startDate, endDate, hospitalId)
      case 'doctor_revenue':
        return await getDoctorRevenueReport(startDate, endDate, hospitalId)
      case 'daily_collection':
        return details
          ? await getDailyCollectionReport(startDate, endDate, hospitalId)
          : await getDailyCollectionTotals(startDate, endDate, hospitalId)
      default:
        return NextResponse.json(
          { error: await translateError('Invalid report type') },
          { status: 400 }
        )
    }
  } catch (error) {
    logger.error({ err: error }, 'Error generating report:')
    return NextResponse.json(
      {
        error: await translateError('Failed to generate report'),
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}

// Summary Report
async function getSummaryReport(startDate: Date, endDate: Date, hospitalId: string) {
  const dateFilter = {
    gte: startDate,
    lte: endDate,
  }

  const [
    invoiceSummary,
    paymentSummary,
    outstandingSummary,
    insuranceSummary,
    paymentMethodBreakdown,
    invoiceStatusBreakdown,
  ] = await Promise.all([
    // Invoice summary
    prisma.invoice.aggregate({
      where: { hospitalId, createdAt: dateFilter },
      _sum: { totalAmount: true, discountAmount: true },
      _count: true,
    }),
    // Payment summary
    prisma.payment.aggregate({
      where: {
        hospitalId,
        paymentDate: dateFilter,
        status: 'COMPLETED',
      },
      _sum: { amount: true },
      _count: true,
    }),
    // Outstanding summary
    prisma.invoice.aggregate({
      where: {
        hospitalId,
        status: { in: ['PENDING', 'PARTIALLY_PAID', 'OVERDUE'] },
      },
      _sum: { balanceAmount: true },
      _count: true,
    }),
    // Insurance summary
    prisma.insuranceClaim.aggregate({
      where: {
        hospitalId,
        submittedDate: dateFilter,
        status: { not: 'DRAFT' },
      },
      _sum: { claimAmount: true, settledAmount: true },
      _count: true,
    }),
    // Payment method breakdown
    prisma.payment.groupBy({
      by: ['paymentMethod'],
      where: {
        hospitalId,
        paymentDate: dateFilter,
        status: 'COMPLETED',
      },
      _sum: { amount: true },
      _count: true,
    }),
    // Invoice status breakdown
    prisma.invoice.groupBy({
      by: ['status'],
      where: { hospitalId, createdAt: dateFilter },
      _sum: { totalAmount: true },
      _count: true,
    }),
  ])

  return NextResponse.json({
    period: { startDate, endDate },
    summary: {
      totalBilled: invoiceSummary._sum.totalAmount || 0,
      totalDiscounts: invoiceSummary._sum.discountAmount || 0,
      invoiceCount: invoiceSummary._count,
      totalCollected: paymentSummary._sum.amount || 0,
      paymentCount: paymentSummary._count,
      totalOutstanding: outstandingSummary._sum.balanceAmount || 0,
      outstandingInvoices: outstandingSummary._count,
      insuranceClaimed: insuranceSummary._sum.claimAmount || 0,
      insuranceSettled: insuranceSummary._sum.settledAmount || 0,
      insuranceClaimCount: insuranceSummary._count,
    },
    breakdowns: {
      byPaymentMethod: paymentMethodBreakdown.map((item) => ({
        method: item.paymentMethod,
        amount: item._sum.amount || 0,
        count: item._count,
      })),
      byInvoiceStatus: invoiceStatusBreakdown.map((item) => ({
        status: item.status,
        amount: item._sum.totalAmount || 0,
        count: item._count,
      })),
    },
  })
}

// Revenue Report
async function getRevenueReport(startDate: Date, endDate: Date, hospitalId: string) {
  // Each day's figures. taxAmount is the country-agnostic scalar total (IGST/VAT
  // included); it is backfilled from cgst+sgst for historical rows, but guard
  // just in case.
  const days = await prisma.$queryRaw<
    Record<'date' | 'billed' | 'collected' | 'discount' | 'tax' | 'count', unknown>[]
  >`
    SELECT
      DATE_FORMAT(createdAt, '%Y-%m-%d') as date,
      SUM(totalAmount) as billed,
      SUM(paidAmount) as collected,
      SUM(discountAmount) as discount,
      SUM(IF(taxAmount <> 0, taxAmount, cgstAmount + sgstAmount)) as tax,
      COUNT(*) as count
    FROM \`Invoice\`
    WHERE hospitalId = ${hospitalId}
    AND createdAt >= ${startDate}
    AND createdAt <= ${endDate}
    AND status <> 'CANCELLED'
    GROUP BY DATE_FORMAT(createdAt, '%Y-%m-%d')
    ORDER BY date ASC`

  const dailyData = days.map((day) => ({
    date: String(day.date),
    billed: Number(day.billed),
    collected: Number(day.collected),
    discount: Number(day.discount),
    tax: Number(day.tax),
    count: Number(day.count),
  }))

  // Calculate totals
  const totals = {
    totalBilled: 0,
    totalCollected: 0,
    totalDiscount: 0,
    totalTax: 0,
    invoiceCount: 0,
  }

  dailyData.forEach((day) => {
    totals.totalBilled += day.billed
    totals.totalCollected += day.collected
    totals.totalDiscount += day.discount
    totals.totalTax += day.tax
    totals.invoiceCount += day.count
  })

  return NextResponse.json({
    period: { startDate, endDate },
    dailyData,
    totals,
  })
}

// Payments Report
async function getPaymentsReport(startDate: Date, endDate: Date, hospitalId: string) {
  const payments = await prisma.payment.findMany({
    where: {
      hospitalId,
      paymentDate: {
        gte: startDate,
        lte: endDate,
      },
      status: 'COMPLETED',
    },
    include: {
      invoice: {
        select: {
          invoiceNo: true,
          patient: {
            select: {
              patientId: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      },
    },
    orderBy: { paymentDate: 'desc' },
  })

  // Group by payment method
  const byMethod: Record<
    string,
    {
      method: string
      total: number
      count: number
    }
  > = {}

  payments.forEach((payment) => {
    const method = payment.paymentMethod
    if (!byMethod[method]) {
      byMethod[method] = { method, total: 0, count: 0 }
    }
    byMethod[method].total += Number(payment.amount)
    byMethod[method].count += 1
  })

  // Calculate totals
  const totalAmount = payments.reduce((sum, p) => sum + Number(p.amount), 0)

  return NextResponse.json({
    period: { startDate, endDate },
    payments,
    byMethod: Object.values(byMethod),
    totals: {
      totalAmount,
      totalCount: payments.length,
    },
  })
}

// Outstanding Report
async function getOutstandingReport(hospitalId: string) {
  const outstandingInvoices = await prisma.invoice.findMany({
    where: {
      hospitalId,
      status: { in: ['PENDING', 'PARTIALLY_PAID', 'OVERDUE'] },
      balanceAmount: { gt: 0 },
    },
    include: {
      patient: {
        select: {
          id: true,
          patientId: true,
          firstName: true,
          lastName: true,
          phone: true,
        },
      },
    },
    orderBy: [{ dueDate: 'asc' }, { balanceAmount: 'desc' }],
  })

  // Calculate aging buckets
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const aging = {
    current: { amount: 0, count: 0 }, // Not yet due
    days1_30: { amount: 0, count: 0 }, // 1-30 days overdue
    days31_60: { amount: 0, count: 0 }, // 31-60 days overdue
    days61_90: { amount: 0, count: 0 }, // 61-90 days overdue
    over90: { amount: 0, count: 0 }, // Over 90 days overdue
  }

  outstandingInvoices.forEach((invoice) => {
    const balance = Number(invoice.balanceAmount)
    const dueDate = invoice.dueDate ? new Date(invoice.dueDate) : new Date(invoice.createdAt)
    dueDate.setHours(0, 0, 0, 0)

    const daysDiff = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24))

    if (daysDiff <= 0) {
      aging.current.amount += balance
      aging.current.count += 1
    } else if (daysDiff <= 30) {
      aging.days1_30.amount += balance
      aging.days1_30.count += 1
    } else if (daysDiff <= 60) {
      aging.days31_60.amount += balance
      aging.days31_60.count += 1
    } else if (daysDiff <= 90) {
      aging.days61_90.amount += balance
      aging.days61_90.count += 1
    } else {
      aging.over90.amount += balance
      aging.over90.count += 1
    }
  })

  const totalOutstanding = outstandingInvoices.reduce(
    (sum, inv) => sum + Number(inv.balanceAmount),
    0
  )

  return NextResponse.json({
    invoices: outstandingInvoices,
    aging,
    totals: {
      totalOutstanding,
      invoiceCount: outstandingInvoices.length,
    },
  })
}

/** The outstanding report's figures without the invoices, for Billing's overview. */
async function getOutstandingTotals(hospitalId: string) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const daysAgo = (days: number) => {
    const date = new Date(today)
    date.setDate(date.getDate() - days)
    return date
  }

  // The bucket is how many of these dates an invoice's due date lies before.
  const due = Prisma.sql`COALESCE(dueDate, createdAt)`
  const rows = await prisma.$queryRaw<Record<'bucket' | 'amount' | 'count', unknown>[]>`
    SELECT
      (${due} < ${today}) + (${due} < ${daysAgo(30)}) + (${due} < ${daysAgo(60)})
        + (${due} < ${daysAgo(90)}) as bucket,
      SUM(balanceAmount) as amount,
      COUNT(*) as count
    FROM \`Invoice\`
    WHERE hospitalId = ${hospitalId}
    AND status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE')
    AND balanceAmount > 0
    GROUP BY bucket`

  const bucket = (n: number) => {
    const row = rows.find((r) => Number(r.bucket) === n)
    return { amount: Number(row?.amount ?? 0), count: Number(row?.count ?? 0) }
  }
  const aging = {
    current: bucket(0),
    days1_30: bucket(1),
    days31_60: bucket(2),
    days61_90: bucket(3),
    over90: bucket(4),
  }
  const buckets = Object.values(aging)
  return NextResponse.json({
    aging,
    totals: {
      totalOutstanding: cents(buckets.reduce((sum, b) => sum + b.amount, 0)),
      invoiceCount: buckets.reduce((sum, b) => sum + b.count, 0),
    },
  })
}

/** Adding decimals up in JavaScript leaves traces like 0.30000000000000004. */
const cents = (amount: number) => Math.round(amount * 100) / 100

// Procedure Revenue Report
async function getProcedureRevenueReport(startDate: Date, endDate: Date, hospitalId: string) {
  const groups = await prisma.treatment.groupBy({
    by: ['procedureId'],
    where: {
      hospitalId,
      createdAt: {
        gte: startDate,
        lte: endDate,
      },
      status: { in: ['COMPLETED', 'IN_PROGRESS'] },
    },
    _sum: { cost: true },
    _count: true,
  })
  const procedures = await prisma.procedure.findMany({
    where: { id: { in: groups.map((group) => group.procedureId) } },
    select: { id: true, code: true, name: true, category: true },
  })

  // By procedure
  const byProcedure: Record<
    string,
    {
      procedureId: string
      code: string
      name: string
      category: string
      totalRevenue: number
      count: number
      avgRevenue: number
    }
  > = {}

  procedures.forEach((procedure) => {
    const group = groups.find((g) => g.procedureId === procedure.id)!
    byProcedure[procedure.id] = {
      procedureId: procedure.id,
      code: procedure.code,
      name: procedure.name,
      category: procedure.category,
      totalRevenue: Number(group._sum.cost ?? 0),
      count: group._count,
      avgRevenue: 0,
    }
  })

  // Calculate averages
  Object.values(byProcedure).forEach((proc) => {
    proc.avgRevenue = proc.count > 0 ? proc.totalRevenue / proc.count : 0
  })

  // Group by category
  const byCategory: Record<
    string,
    {
      category: string
      totalRevenue: number
      count: number
    }
  > = {}

  Object.values(byProcedure).forEach((proc) => {
    const cat = proc.category
    if (!byCategory[cat]) {
      byCategory[cat] = { category: cat, totalRevenue: 0, count: 0 }
    }
    byCategory[cat].totalRevenue += proc.totalRevenue
    byCategory[cat].count += proc.count
  })

  // Sort by revenue
  const proceduresList = Object.values(byProcedure).sort((a, b) => b.totalRevenue - a.totalRevenue)

  const totalRevenue = proceduresList.reduce((sum, p) => sum + p.totalRevenue, 0)
  const totalTreatments = proceduresList.reduce((sum, p) => sum + p.count, 0)

  return NextResponse.json({
    period: { startDate, endDate },
    byProcedure: proceduresList,
    byCategory: Object.values(byCategory).sort((a, b) => b.totalRevenue - a.totalRevenue),
    totals: {
      totalRevenue,
      totalTreatments,
    },
  })
}

// Doctor Revenue Report
async function getDoctorRevenueReport(startDate: Date, endDate: Date, hospitalId: string) {
  const groups = await prisma.treatment.groupBy({
    by: ['doctorId', 'procedureId'],
    where: {
      hospitalId,
      createdAt: {
        gte: startDate,
        lte: endDate,
      },
      status: { in: ['COMPLETED', 'IN_PROGRESS'] },
    },
    _sum: { cost: true },
    _count: true,
  })
  const [doctors, procedures] = await Promise.all([
    prisma.staff.findMany({
      where: { id: { in: [...new Set(groups.map((group) => group.doctorId))] } },
      select: { id: true, firstName: true, lastName: true, specialization: true },
    }),
    prisma.procedure.findMany({
      where: { id: { in: [...new Set(groups.map((group) => group.procedureId))] } },
      select: { id: true, name: true },
    }),
  ])
  const procedureNames = new Map(procedures.map((p) => [p.id, p.name]))

  // By doctor
  const byDoctor: Record<
    string,
    {
      doctorId: string
      name: string
      specialization: string | null
      totalRevenue: number
      treatmentCount: number
      avgPerTreatment: number
      procedures: Record<string, number>
    }
  > = {}

  doctors.forEach((doctor) => {
    const entry = (byDoctor[doctor.id] = {
      doctorId: doctor.id,
      name: `${doctor.firstName} ${doctor.lastName}`,
      specialization: doctor.specialization,
      totalRevenue: 0,
      treatmentCount: 0,
      avgPerTreatment: 0,
      procedures: {} as Record<string, number>,
    })
    groups.forEach((group) => {
      if (group.doctorId !== doctor.id) return
      entry.totalRevenue = cents(entry.totalRevenue + Number(group._sum.cost ?? 0))
      entry.treatmentCount += group._count
      const name = procedureNames.get(group.procedureId)
      if (name) entry.procedures[name] = (entry.procedures[name] || 0) + group._count
    })
  })

  // Calculate averages and format procedures
  const doctorsList = Object.values(byDoctor)
    .map((doc) => {
      doc.avgPerTreatment = doc.treatmentCount > 0 ? doc.totalRevenue / doc.treatmentCount : 0

      // Get top 5 procedures
      const topProcedures = Object.entries(doc.procedures)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([name, count]) => ({ name, count }))

      return {
        ...doc,
        topProcedures,
      }
    })
    .sort((a, b) => b.totalRevenue - a.totalRevenue)

  const totalRevenue = doctorsList.reduce((sum, d) => sum + d.totalRevenue, 0)
  const totalTreatments = doctorsList.reduce((sum, d) => sum + d.treatmentCount, 0)

  return NextResponse.json({
    period: { startDate, endDate },
    byDoctor: doctorsList,
    totals: {
      totalRevenue,
      totalTreatments,
      doctorCount: doctorsList.length,
    },
  })
}

/** The daily collection's figures without the payments, as its page shows them. */
async function getDailyCollectionTotals(startDate: Date, endDate: Date, hospitalId: string) {
  const rows = await prisma.$queryRaw<
    Record<'date' | 'paymentMethod' | 'amount' | 'count', unknown>[]
  >`
    SELECT
      DATE_FORMAT(paymentDate, '%Y-%m-%d') as date,
      paymentMethod,
      SUM(amount) as amount,
      COUNT(*) as count
    FROM \`Payment\`
    WHERE hospitalId = ${hospitalId}
    AND paymentDate >= ${startDate}
    AND paymentDate <= ${endDate}
    AND status = 'COMPLETED'
    GROUP BY DATE_FORMAT(paymentDate, '%Y-%m-%d'), paymentMethod
    ORDER BY date ASC`

  // ONLINE has no column of its own; it counts towards the day's total.
  const columns: Record<string, keyof typeof none> = {
    CASH: 'cash',
    CARD: 'card',
    UPI: 'upi',
    BANK_TRANSFER: 'bankTransfer',
    CHEQUE: 'cheque',
    INSURANCE: 'insurance',
    WALLET: 'wallet',
  }
  const none = { cash: 0, card: 0, upi: 0, bankTransfer: 0, cheque: 0, insurance: 0, wallet: 0 }
  const days = new Map<string, { date: string; total: number; count: number } & typeof none>()
  for (const row of rows) {
    const date = String(row.date)
    const day = days.get(date) ?? { date, ...none, total: 0, count: 0 }
    const column = columns[String(row.paymentMethod)]
    if (column) day[column] = Number(row.amount)
    day.total = cents(day.total + Number(row.amount))
    day.count += Number(row.count)
    days.set(date, day)
  }
  const dailyData = [...days.values()]

  return NextResponse.json({
    period: { startDate, endDate },
    dailyData,
    totals: {
      totalCollection: cents(dailyData.reduce((sum, day) => sum + day.total, 0)),
      totalPayments: dailyData.reduce((sum, day) => sum + day.count, 0),
      daysWithCollection: dailyData.length,
    },
  })
}

// Daily Collection Report
async function getDailyCollectionReport(startDate: Date, endDate: Date, hospitalId: string) {
  const payments = await prisma.payment.findMany({
    where: {
      hospitalId,
      paymentDate: {
        gte: startDate,
        lte: endDate,
      },
      status: 'COMPLETED',
    },
    include: {
      invoice: {
        select: {
          invoiceNo: true,
          patient: {
            select: {
              patientId: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      },
    },
    orderBy: { paymentDate: 'asc' },
  })

  // Group by date
  const dailyCollection: Record<
    string,
    {
      date: string
      cash: number
      card: number
      upi: number
      bankTransfer: number
      cheque: number
      insurance: number
      wallet: number
      total: number
      count: number
      payments: any[]
    }
  > = {}

  payments.forEach((payment) => {
    const dateKey = payment.paymentDate.toISOString().split('T')[0]
    if (!dailyCollection[dateKey]) {
      dailyCollection[dateKey] = {
        date: dateKey,
        cash: 0,
        card: 0,
        upi: 0,
        bankTransfer: 0,
        cheque: 0,
        insurance: 0,
        wallet: 0,
        total: 0,
        count: 0,
        payments: [],
      }
    }

    const amount = Number(payment.amount)
    dailyCollection[dateKey].total += amount
    dailyCollection[dateKey].count += 1

    switch (payment.paymentMethod) {
      case 'CASH':
        dailyCollection[dateKey].cash += amount
        break
      case 'CARD':
        dailyCollection[dateKey].card += amount
        break
      case 'UPI':
        dailyCollection[dateKey].upi += amount
        break
      case 'BANK_TRANSFER':
        dailyCollection[dateKey].bankTransfer += amount
        break
      case 'CHEQUE':
        dailyCollection[dateKey].cheque += amount
        break
      case 'INSURANCE':
        dailyCollection[dateKey].insurance += amount
        break
      case 'WALLET':
        dailyCollection[dateKey].wallet += amount
        break
    }

    dailyCollection[dateKey].payments.push({
      paymentNo: payment.paymentNo,
      amount: payment.amount,
      method: payment.paymentMethod,
      invoiceNo: payment.invoice.invoiceNo,
      patient: payment.invoice.patient
        ? `${payment.invoice.patient.firstName} ${payment.invoice.patient.lastName}`
        : 'Unknown',
    })
  })

  const totalCollection = Object.values(dailyCollection).reduce((sum, day) => sum + day.total, 0)

  return NextResponse.json({
    period: { startDate, endDate },
    dailyData: Object.values(dailyCollection),
    totals: {
      totalCollection,
      totalPayments: payments.length,
      daysWithCollection: Object.keys(dailyCollection).length,
    },
  })
}
