import { prisma } from '@/lib/prisma'

/**
 * Whether someone may create a new clinic at /signup.
 *
 * The first clinic can always be created, which is how an install is set up.
 * After that it's closed: most servers run one clinic, and a stranger who can
 * sign up becomes a signed-in user of the same server. Set CLINIC_SIGNUP to
 * "open" on a server that is meant to take in new clinics, or to "closed" to
 * refuse even the first.
 */
export async function clinicSignupOpen(setting = process.env.CLINIC_SIGNUP): Promise<boolean> {
  const choice = (setting ?? '').trim().toLowerCase()
  if (choice === 'open') return true
  if (choice === 'closed') return false
  return (await prisma.hospital.findFirst({ select: { id: true } })) === null
}
