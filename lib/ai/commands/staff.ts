/**
 * Staff listing command for the AI assistant.
 */

import { prisma } from '@/lib/prisma'

export async function execShowStaff(hospitalId: string) {
  const staff = await prisma.staff.findMany({
    where: { hospitalId, isActive: true },
    include: { user: { select: { role: true } } },
    orderBy: { firstName: 'asc' },
  })

  return {
    success: true,
    count: staff.length,
    staff: staff.map((s) => ({
      employeeId: s.employeeId,
      name: `${s.firstName} ${s.lastName}`,
      role: s.user.role,
      phone: s.phone,
      specialization: s.specialization,
    })),
  }
}

// ---------------------------------------------------------------------------
// 9. DAILY SUMMARY / ANALYTICS
// ---------------------------------------------------------------------------
