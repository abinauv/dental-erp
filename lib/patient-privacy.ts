import { medicalAccess } from '@/lib/medical-history'

/** Who works with invoices and payments: the roles with the Billing menu. */
export function opensBilling(role: string): boolean {
  return ['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'].includes(role)
}

/** Who sees, on a patient's page, what was charged and paid: also the doctors. */
export function seesCharges(role: string): boolean {
  return role === 'DOCTOR' || opensBilling(role)
}

/** The ID number is for those who register patients; everyone else goes without. */
export function seesIdNumber(role: string): boolean {
  return role === 'ADMIN' || role === 'RECEPTIONIST'
}

/**
 * A patient's own row for a role: without the ID number, and without the AI
 * summary, which is written from the medical history. The history itself is a
 * record of its own: see lib/medical-history.
 */
export function redactPatient<T extends object>(patient: T, role: string): T {
  const copy = { ...patient } as Record<string, unknown>
  if (!seesIdNumber(role)) delete copy.aadharNumber
  if (medicalAccess(role) !== 'full') {
    delete copy.aiSummary
    delete copy.aiSummaryAt
  }
  return copy as T
}
