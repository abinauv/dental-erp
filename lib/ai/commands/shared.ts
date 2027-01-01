/**
 * Small lookups every command needs: resolve a patient or a doctor by
 * free text, and generate the next sequential number for a model.
 *
 * Extracted from command-executors.ts, which held every AI command in one
 * 1,433-line module.
 */

import { prisma } from '@/lib/prisma'

export async function findPatient(hospitalId: string, query: string) {
  return prisma.patient.findFirst({
    where: {
      hospitalId,
      OR: [
        { patientId: query },
        { firstName: { contains: query } },
        { lastName: { contains: query } },
        { phone: { contains: query } },
      ],
    },
  })
}

/** Find a staff/doctor by name */

export async function findDoctor(hospitalId: string, name?: string) {
  if (name) {
    return prisma.staff.findFirst({
      where: {
        hospitalId,
        isActive: true,
        OR: [{ firstName: { contains: name } }, { lastName: { contains: name } }],
      },
    })
  }
  return prisma.staff.findFirst({ where: { hospitalId, isActive: true } })
}

/** Generate sequential number like APT-00001 */

export async function nextNumber(hospitalId: string, model: string, prefix: string) {
  const count = await (prisma as any)[model].count({ where: { hospitalId } })
  return `${prefix}-${String(count + 1).padStart(5, '0')}`
}

// ---------------------------------------------------------------------------
// 1. PATIENT MANAGEMENT
// ---------------------------------------------------------------------------
