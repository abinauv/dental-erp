/**
 * Billing commands for the AI assistant: raise an invoice from unbilled
 * treatments, record a payment, list invoices, check overdue balances and
 * summarise revenue.
 */

import { prisma } from '@/lib/prisma'
import { Prisma } from '@/lib/generated/prisma/client'
import { getTaxProvider } from '@/lib/tax'
import { findPatient, nextNumber } from './shared'

export async function execCreateInvoice(params: Record<string, string>, hospitalId: string) {
  const patient = await findPatient(hospitalId, params.query || params.patientName)
  if (!patient)
    return { success: false, message: `Patient "${params.query || params.patientName}" not found.` }

  const unbilled = await prisma.treatment.findMany({
    where: { hospitalId, patientId: patient.id, status: 'COMPLETED', invoiceItems: { none: {} } },
    include: { procedure: { select: { name: true } } },
  })
  if (unbilled.length === 0)
    return {
      success: false,
      message: `No unbilled completed treatments for ${patient.firstName} ${patient.lastName}.`,
    }

  const subtotal = unbilled.reduce((s, t) => s + Number(t.cost), 0)
  const cgstRate = 9
  const sgstRate = 9
  const taxableAmount = subtotal

  // Tax via the clinic's provider; place-of-supply (patient vs clinic region)
  // drives India's intra/inter-state split.
  const hospital = await prisma.hospital.findUnique({
    where: { id: hospitalId },
    select: { country: true, state: true },
  })
  const taxResult = getTaxProvider(hospital?.country).calculate(taxableAmount, {
    placeOfSupply: patient.state ?? undefined,
    clinicRegion: hospital?.state ?? undefined,
    rates: { cgstRate, sgstRate },
  })
  const cgstAmount = taxResult.components.find((c) => c.code === 'CGST')?.amount ?? 0
  const sgstAmount = taxResult.components.find((c) => c.code === 'SGST')?.amount ?? 0
  const totalAmount = subtotal + taxResult.totalTax

  const invoiceNo = await nextNumber(hospitalId, 'invoice', 'INV')

  const invoice = await prisma.invoice.create({
    data: {
      hospitalId,
      invoiceNo,
      patientId: patient.id,
      subtotal,
      taxableAmount,
      cgstRate,
      sgstRate,
      cgstAmount,
      sgstAmount,
      taxComponents: taxResult.components as unknown as Prisma.InputJsonValue,
      taxAmount: taxResult.totalTax,
      totalAmount,
      balanceAmount: totalAmount,
      status: 'PENDING',
      items: {
        create: unbilled.map((t) => ({
          treatmentId: t.id,
          description: t.procedure.name,
          unitPrice: Number(t.cost),
          amount: Number(t.cost),
        })),
      },
    },
  })

  return {
    success: true,
    message: `Invoice ${invoice.invoiceNo} created for ${patient.firstName} ${patient.lastName}. Subtotal: ₹${subtotal.toLocaleString('en-IN')}, GST: ₹${taxResult.totalTax.toFixed(2)}, Total: ₹${totalAmount.toFixed(2)}. Includes ${unbilled.length} treatment(s).`,
    invoiceNo: invoice.invoiceNo,
  }
}

export async function execRecordPayment(params: Record<string, string>, hospitalId: string) {
  if (!params.invoiceNo && !params.patientName) {
    return { success: false, message: 'Provide an invoice number or patient name.' }
  }

  let invoice
  if (params.invoiceNo) {
    invoice = await prisma.invoice.findFirst({
      where: {
        hospitalId,
        invoiceNo: params.invoiceNo,
        status: { in: ['PENDING', 'PARTIALLY_PAID', 'OVERDUE'] },
      },
      include: { patient: { select: { firstName: true, lastName: true } } },
    })
  } else {
    const patient = await findPatient(hospitalId, params.patientName)
    if (!patient) return { success: false, message: `Patient "${params.patientName}" not found.` }
    invoice = await prisma.invoice.findFirst({
      where: {
        hospitalId,
        patientId: patient.id,
        status: { in: ['PENDING', 'PARTIALLY_PAID', 'OVERDUE'] },
      },
      include: { patient: { select: { firstName: true, lastName: true } } },
      orderBy: { createdAt: 'desc' },
    })
  }
  if (!invoice) return { success: false, message: 'No pending invoice found.' }

  const amount = params.amount ? parseFloat(params.amount) : Number(invoice.balanceAmount)
  if (amount <= 0) return { success: false, message: 'Payment amount must be positive.' }
  if (amount > Number(invoice.balanceAmount)) {
    return {
      success: false,
      message: `Amount ₹${amount} exceeds balance ₹${Number(invoice.balanceAmount).toLocaleString('en-IN')}.`,
    }
  }

  const paymentNo = await nextNumber(hospitalId, 'payment', 'PAY')
  const method = (params.method?.toUpperCase() || 'CASH') as any

  await prisma.payment.create({
    data: {
      hospitalId,
      paymentNo,
      invoiceId: invoice.id,
      amount,
      paymentMethod: method,
      status: 'COMPLETED',
    },
  })

  const newPaid = Number(invoice.paidAmount) + amount
  const newBalance = Number(invoice.totalAmount) - newPaid

  await prisma.invoice.update({
    where: { id: invoice.id },
    data: {
      paidAmount: newPaid,
      balanceAmount: newBalance,
      status: newBalance <= 0 ? 'PAID' : 'PARTIALLY_PAID',
    },
  })

  return {
    success: true,
    message: `Payment ${paymentNo} of ₹${amount.toLocaleString('en-IN')} recorded for invoice ${invoice.invoiceNo} (${invoice.patient.firstName} ${invoice.patient.lastName}). ${newBalance <= 0 ? 'Invoice fully paid.' : `Remaining balance: ₹${newBalance.toFixed(2)}.`}`,
  }
}

export async function execShowInvoices(params: Record<string, string>, hospitalId: string) {
  const where: any = { hospitalId }
  if (params.status) where.status = params.status.toUpperCase()
  if (params.patientName) {
    const patient = await findPatient(hospitalId, params.patientName)
    if (patient) where.patientId = patient.id
  }

  const invoices = await prisma.invoice.findMany({
    where,
    include: { patient: { select: { firstName: true, lastName: true } } },
    orderBy: { createdAt: 'desc' },
    take: 15,
  })

  return {
    success: true,
    count: invoices.length,
    invoices: invoices.map((i) => ({
      invoiceNo: i.invoiceNo,
      patient: `${i.patient.firstName} ${i.patient.lastName}`,
      total: `₹${Number(i.totalAmount).toLocaleString('en-IN')}`,
      paid: `₹${Number(i.paidAmount).toLocaleString('en-IN')}`,
      balance: `₹${Number(i.balanceAmount).toLocaleString('en-IN')}`,
      status: i.status,
      date: i.createdAt.toISOString().split('T')[0],
    })),
  }
}

export async function execCheckOverdue(hospitalId: string) {
  const overdue = await prisma.invoice.findMany({
    where: { hospitalId, status: 'OVERDUE' },
    include: { patient: { select: { firstName: true, lastName: true } } },
    orderBy: { createdAt: 'asc' },
    take: 10,
  })
  return {
    success: true,
    count: overdue.length,
    totalOverdue: `₹${overdue.reduce((s, i) => s + Number(i.balanceAmount), 0).toLocaleString('en-IN')}`,
    invoices: overdue.map((i) => ({
      invoiceNo: i.invoiceNo,
      patient: `${i.patient.firstName} ${i.patient.lastName}`,
      balance: `₹${Number(i.balanceAmount).toLocaleString('en-IN')}`,
    })),
  }
}

export async function execShowRevenue(params: Record<string, string>, hospitalId: string) {
  const now = new Date()
  const period = params.period || 'this_month'
  let startDate: Date
  switch (period) {
    case 'today':
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      break
    case 'this_week':
      startDate = new Date(now)
      startDate.setDate(now.getDate() - now.getDay())
      break
    case 'last_month':
      startDate = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      break
    case 'this_quarter':
      startDate = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1)
      break
    default:
      startDate = new Date(now.getFullYear(), now.getMonth(), 1)
  }

  const invoices = await prisma.invoice.findMany({
    where: { hospitalId, createdAt: { gte: startDate }, status: { not: 'CANCELLED' } },
    select: { totalAmount: true, paidAmount: true },
  })
  const billed = invoices.reduce((s, i) => s + Number(i.totalAmount), 0)
  const collected = invoices.reduce((s, i) => s + Number(i.paidAmount), 0)

  return {
    success: true,
    period,
    totalBilled: `₹${billed.toLocaleString('en-IN')}`,
    totalCollected: `₹${collected.toLocaleString('en-IN')}`,
    collectionRate: billed > 0 ? `${((collected / billed) * 100).toFixed(1)}%` : 'N/A',
    invoiceCount: invoices.length,
  }
}

// ---------------------------------------------------------------------------
// 5. INVENTORY
// ---------------------------------------------------------------------------
