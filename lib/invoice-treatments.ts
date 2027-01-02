import { prisma } from '@/lib/prisma'

/** Whether the treatments these invoice lines bill are all this patient's own. */
export async function billsOwnTreatments(
  hospitalId: string,
  patientId: string,
  items: { treatmentId?: unknown }[]
): Promise<boolean> {
  const ids = [...new Set(items.flatMap((i) => (i.treatmentId ? [String(i.treatmentId)] : [])))]
  if (!ids.length) return true
  const own = await prisma.treatment.count({ where: { id: { in: ids }, hospitalId, patientId } })
  return own === ids.length
}
