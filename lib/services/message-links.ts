import prisma from '@/lib/prisma'

/**
 * Check that the patients and the template a message names are this clinic's
 * own. Returns what wasn't found, or null if all is well.
 */
export async function findMissingLink(
  hospitalId: string,
  patientIds: (string | undefined)[],
  templateId?: string
): Promise<'Patient not found' | 'Template not found' | null> {
  const ids = [...new Set(patientIds.filter((id): id is string => !!id))]
  if (ids.length) {
    const found = await prisma.patient.findMany({
      where: { id: { in: ids }, hospitalId },
      select: { id: true },
    })
    if (found.length !== ids.length) return 'Patient not found'
  }

  if (templateId) {
    const template = await prisma.communicationTemplate.findFirst({
      where: { id: templateId, hospitalId },
      select: { id: true },
    })
    if (!template) return 'Template not found'
  }

  return null
}
