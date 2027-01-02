/**
 * The gateways here are set up to charge Indian rupees, and every order is in
 * rupees. A clinic that bills in another currency can't use them: the patient
 * would be charged the same number in rupees.
 */
export function chargesInRupees(clinic: { currency: string | null }): boolean {
  return (clinic.currency || 'INR') === 'INR'
}

export const RUPEES_ONLY =
  'Online payment works in Indian rupees only, and this clinic bills in another currency'
