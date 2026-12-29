import type { APIRequestContext, BrowserContext } from '@playwright/test'
import { loadEnvConfig } from '@next/env'
import { SignJWT } from 'jose'

loadEnvConfig(process.cwd())

/**
 * Signs a patient in to the patient portal for a test, without the SMS code:
 * the session cookie the portal sets after the OTP (lib/patient-auth), signed
 * with the server's NEXTAUTH_SECRET, which the E2E run shares with the app.
 *
 * `staff` is a signed-in staff request context, used to find a patient of the
 * staff member's clinic.
 */
export async function signInPatient(
  staff: APIRequestContext,
  browser: BrowserContext,
  baseURL: string
) {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error('NEXTAUTH_SECRET must be set for portal tests')

  const session = await (await staff.get('/api/auth/get-session')).json()
  const { patients } = await (await staff.get('/api/patients?limit=1')).json()
  const patient = patients[0]

  const token = await new SignJWT({
    patientId: patient.id,
    hospitalId: session.user.hospitalId,
    phone: patient.phone,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret))

  await browser.addCookies([{ name: 'patient-portal-token', value: token, url: baseURL }])
  return patient as { id: string; firstName: string; lastName: string }
}
