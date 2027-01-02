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

export function redactPatient<T extends object>(patient: T, role: string): T {
  if (seesIdNumber(role)) return patient
  const copy = { ...patient } as Record<string, unknown>
  delete copy.aadharNumber
  return copy as T
}
