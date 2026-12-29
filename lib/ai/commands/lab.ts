/**
 * Lab-order commands for the AI assistant: create, update status and list.
 */

import { prisma } from '@/lib/prisma'
import { findPatient, nextNumber } from './shared'

export async function execCreateLabOrder(params: Record<string, string>, hospitalId: string) {
  const patient = await findPatient(hospitalId, params.patientName)
  if (!patient) return { success: false, message: `Patient "${params.patientName}" not found.` }

  const vendor = await prisma.labVendor.findFirst({
    where: { hospitalId, isActive: true, OR: [{ name: { contains: params.labName || '' } }] },
  })
  if (!vendor)
    return {
      success: false,
      message: params.labName
        ? `Lab vendor "${params.labName}" not found.`
        : 'No active lab vendors found.',
    }

  const orderNumber = await nextNumber(hospitalId, 'labOrder', 'LAB')

  const order = await prisma.labOrder.create({
    data: {
      hospitalId,
      orderNumber,
      patientId: patient.id,
      labVendorId: vendor.id,
      workType: (params.workType as any) || 'CROWN',
      estimatedCost: params.cost ? parseFloat(params.cost) : 0,
      description: params.description || undefined,
      toothNumbers: params.toothNumbers || undefined,
      shadeGuide: params.shade || undefined,
      status: 'CREATED',
    },
  })

  return {
    success: true,
    message: `Lab order ${order.orderNumber} created: ${params.workType || 'CROWN'} for ${patient.firstName} ${patient.lastName}, sent to ${vendor.name}.`,
  }
}

export async function execUpdateLabOrder(params: Record<string, string>, hospitalId: string) {
  const order = await prisma.labOrder.findFirst({
    where: { hospitalId, orderNumber: params.orderNumber },
    include: { patient: { select: { firstName: true, lastName: true } } },
  })
  if (!order) return { success: false, message: `Lab order "${params.orderNumber}" not found.` }

  const validStatuses = [
    'CREATED',
    'SENT_TO_LAB',
    'IN_PROGRESS',
    'QUALITY_CHECK',
    'READY',
    'DELIVERED',
    'FITTED',
    'REMAKE_REQUIRED',
    'CANCELLED',
  ]
  if (params.status && !validStatuses.includes(params.status)) {
    return { success: false, message: `Invalid status. Valid options: ${validStatuses.join(', ')}` }
  }

  const data: any = {}
  if (params.status) {
    data.status = params.status
    if (params.status === 'SENT_TO_LAB') data.sentDate = new Date()
    if (params.status === 'READY' || params.status === 'DELIVERED') data.receivedDate = new Date()
    if (params.status === 'FITTED') data.deliveredDate = new Date()
  }
  if (params.notes) data.notes = params.notes

  await prisma.labOrder.update({ where: { id: order.id }, data })

  return {
    success: true,
    message: `Lab order ${order.orderNumber} for ${order.patient.firstName} ${order.patient.lastName} updated to ${params.status || 'updated'}.`,
  }
}

export async function execShowLabOrders(params: Record<string, string>, hospitalId: string) {
  const where: any = { hospitalId }
  if (params.status) where.status = params.status
  if (params.patientName) {
    const patient = await findPatient(hospitalId, params.patientName)
    if (patient) where.patientId = patient.id
  }

  const orders = await prisma.labOrder.findMany({
    where,
    include: {
      patient: { select: { firstName: true, lastName: true } },
      labVendor: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 15,
  })

  return {
    success: true,
    count: orders.length,
    orders: orders.map((o) => ({
      orderNumber: o.orderNumber,
      patient: `${o.patient.firstName} ${o.patient.lastName}`,
      lab: o.labVendor.name,
      workType: o.workType,
      status: o.status,
      date: o.orderDate.toISOString().split('T')[0],
    })),
  }
}

// ---------------------------------------------------------------------------
// 7. PRESCRIPTIONS
// ---------------------------------------------------------------------------
