import { Prisma } from '@/lib/generated/prisma/client'
import { prisma } from '@/lib/prisma'

/**
 * Searching appointments, invoices and the like by their number or their
 * patient.
 *
 * Asked in one query ("the number contains X, or the patient's name does"),
 * MySQL can use no index: it reads every record of the clinic and looks up the
 * patient of each, once per field. Here the matching patients and numbers are
 * found first, and the records are then fetched by id. The results are the same.
 */

/** With more matches than this, it is quicker to let MySQL go through them all. */
export const SEARCH_ID_LIMIT = 1000

export type PatientSearchField = 'patientId' | 'firstName' | 'lastName' | 'phone'

/** A filter for records whose patient matches `search` in one of `fields`. */
export async function patientMatches(
  hospitalId: string,
  search: string,
  fields: readonly PatientSearchField[]
) {
  const matches: Prisma.PatientWhereInput = {
    OR: fields.map((field) => ({ [field]: { contains: search } })),
  }
  const patients = await prisma.patient.findMany({
    where: { hospitalId, ...matches },
    select: { id: true },
    take: SEARCH_ID_LIMIT + 1,
  })
  return patients.length > SEARCH_ID_LIMIT
    ? { patient: matches }
    : { patientId: { in: patients.map((patient) => patient.id) } }
}

/** The tables this covers, and the column with the record's number. */
const NUMBERS = {
  Appointment: 'appointmentNo',
  Invoice: 'invoiceNo',
  Treatment: 'treatmentNo',
  Prescription: 'prescriptionNo',
} as const

/** A filter for records of `table` whose number contains `search`. */
export async function numberMatches(
  table: keyof typeof NUMBERS,
  hospitalId: string,
  search: string
): Promise<Record<string, { in: string[] } | { contains: string }>> {
  const column = NUMBERS[table]
  // The clinic's numbers are all in one index, but MySQL needs telling to read
  // that rather than the table. It ignores the hint if the index is missing.
  const hint = Prisma.raw(`/*+ INDEX(\`${table}\` \`${table}_hospitalId_${column}_key\`) */`)
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT ${hint} id FROM ${Prisma.raw(`\`${table}\``)}
    WHERE hospitalId = ${hospitalId}
    AND ${Prisma.raw(`\`${column}\``)} LIKE CONCAT('%', ${search}, '%')
    LIMIT ${SEARCH_ID_LIMIT + 1}`
  return rows.length > SEARCH_ID_LIMIT
    ? { [column]: { contains: search } }
    : { id: { in: rows.map((row) => row.id) } }
}
