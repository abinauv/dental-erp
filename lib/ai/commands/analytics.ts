/**
 * The daily summary command: the numbers a clinic asks for at the start of
 * the day.
 */

import { prisma } from '@/lib/prisma'

export async function execDailySummary(hospitalId: string) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const tomorrow = new Date(today)
  tomorrow.setDate(tomorrow.getDate() + 1)

  const [
    totalPatients,
    newPatientsToday,
    todayAppointments,
    completedToday,
    cancelledToday,
    noShowToday,
    pendingInvoices,
    overdueInvoices,
    todayRevenue,
    lowStockCount,
    activeLabOrders,
  ] = await Promise.all([
    prisma.patient.count({ where: { hospitalId } }),
    prisma.patient.count({ where: { hospitalId, createdAt: { gte: today } } }),
    prisma.appointment.count({ where: { hospitalId, scheduledDate: today } }),
    prisma.appointment.count({ where: { hospitalId, scheduledDate: today, status: 'COMPLETED' } }),
    prisma.appointment.count({ where: { hospitalId, scheduledDate: today, status: 'CANCELLED' } }),
    prisma.appointment.count({ where: { hospitalId, scheduledDate: today, status: 'NO_SHOW' } }),
    prisma.invoice.count({ where: { hospitalId, status: { in: ['PENDING', 'PARTIALLY_PAID'] } } }),
    prisma.invoice.count({ where: { hospitalId, status: 'OVERDUE' } }),
    prisma.payment.aggregate({
      where: { hospitalId, paymentDate: { gte: today, lt: tomorrow }, status: 'COMPLETED' },
      _sum: { amount: true },
    }),
    prisma.inventoryItem
      .findMany({
        where: { hospitalId, isActive: true },
        select: { currentStock: true, reorderLevel: true },
      })
      .then((items) => items.filter((i) => i.currentStock <= i.reorderLevel).length),
    prisma.labOrder.count({
      where: { hospitalId, status: { in: ['CREATED', 'SENT_TO_LAB', 'IN_PROGRESS'] } },
    }),
  ])

  return {
    success: true,
    summary: {
      date: today.toISOString().split('T')[0],
      totalPatients,
      newPatientsToday,
      appointments: {
        total: todayAppointments,
        completed: completedToday,
        cancelled: cancelledToday,
        noShow: noShowToday,
        remaining: todayAppointments - completedToday - cancelledToday - noShowToday,
      },
      billing: {
        todayCollected: `₹${Number(todayRevenue._sum.amount || 0).toLocaleString('en-IN')}`,
        pendingInvoices,
        overdueInvoices,
      },
      lowStockItems: lowStockCount,
      activeLabOrders,
    },
  }
}

// ---------------------------------------------------------------------------
// 10. PATIENT DETAILS (deep look-up, extended version of check_patient)
// ---------------------------------------------------------------------------
