import type { APIRequestContext, BrowserContext } from '@playwright/test'
import { SignJWT } from 'jose'

/**
 * Signs a patient in to the patient portal for a test, without the SMS code:
 * the session cookie the portal sets after the OTP (lib/patient-auth), signed
 * with the server's NEXTAUTH_SECRET, which the E2E run shares with the app.
 *
 * `staff` is a signed-in admin's request context, used to find a patient of the
 * clinic and to switch its portal on: a session needs that, and the seeded clinic
 * starts with it off.
 */
export async function signInPatient(
  staff: APIRequestContext,
  browser: BrowserContext,
  baseURL: string
) {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error('NEXTAUTH_SECRET must be set for portal tests')

  const { data: clinic } = await (await staff.get('/api/settings/clinic')).json()
  const { name, phone, address, city, state, pincode } = clinic
  const saved = await staff.post('/api/settings/clinic', {
    data: { name, phone, address, city, state, pincode, patientPortalEnabled: true },
  })
  if (!saved.ok()) throw new Error(`Could not switch the portal on: ${saved.status()}`)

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
