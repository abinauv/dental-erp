// The patient portal's own session: what its token must hold, when it ends, and
// the cookie that carries it. Tokens here are really signed and checked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import '../helpers/jose'
import { SignJWT, decodeJwt } from 'jose'
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '../__mocks__/prisma'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

import {
  clearPatientCookie,
  createPatientToken,
  getAuthenticatedPatient,
  setPatientCookie,
  typedPhone,
} from '@/lib/patient-auth'

const PHONE = '9876543210'
const claims = { patientId: 'p1', hospitalId: 'h1', phone: PHONE }

function sign(payload: Record<string, unknown>, audience?: string) {
  const token = new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h')
  if (audience) token.setAudience(audience)
  return token.sign(new TextEncoder().encode(process.env.NEXTAUTH_SECRET))
}

const requestWith = (token: string) =>
  new NextRequest('http://localhost/api/patient-portal/dashboard', {
    headers: { cookie: `patient-portal-token=${token}` },
  })

beforeEach(() => {
  vi.clearAllMocks()
  prisma.patient.findFirst.mockResolvedValue({ id: 'p1', hospitalId: 'h1', phone: PHONE })
})

describe('typedPhone', () => {
  it.each(['9876543210', '+91 98765 43210', '(555) 123-4567', '+1 (555) 123-4567', '089/123456'])(
    'accepts %s',
    (phone) => {
      expect(typedPhone(phone)).toBe(phone)
    }
  )

  it('trims it, and reads full-width digits as digits', () => {
    expect(typedPhone('  9876543210 ')).toBe('9876543210')
    expect(typedPhone('９８７６５４３２１０')).toBe('9876543210')
  })

  it.each([
    9876543210,
    null,
    undefined,
    { not: '' },
    { contains: '9' },
    ['9876543210'],
    '',
    '123',
    'phone',
    '%',
    `9${'0'.repeat(40)}`,
  ])('answers null for %j', (value) => {
    expect(typedPhone(value)).toBeNull()
  })
})

describe('the patient’s token', () => {
  it('says it is for the patient portal', async () => {
    expect(decodeJwt(await createPatientToken(claims)).aud).toBe('patient-portal')
  })

  it('signs the patient in, by patient and clinic', async () => {
    const patient = await getAuthenticatedPatient(requestWith(await createPatientToken(claims)))
    expect(patient?.id).toBe('p1')
    expect(prisma.patient.findFirst.mock.calls[0][0].where).toMatchObject({
      id: 'p1',
      hospitalId: 'h1',
      isActive: true,
    })
  })

  it('is still accepted without an audience, as issued before', async () => {
    expect(await getAuthenticatedPatient(requestWith(await sign(claims)))).not.toBeNull()
  })

  it('is refused with another audience', async () => {
    expect(await getAuthenticatedPatient(requestWith(await sign(claims, 'mobile')))).toBeNull()
    expect(prisma.patient.findFirst).not.toHaveBeenCalled()
  })

  it.each([
    ['no patient', { hospitalId: 'h1', phone: PHONE }],
    ['no clinic', { patientId: 'p1', phone: PHONE }],
    ['a patient that isn’t text', { ...claims, patientId: { not: '' } }],
    ['a clinic that isn’t text', { ...claims, hospitalId: 1 }],
    ['an empty patient', { ...claims, patientId: '' }],
  ])('is refused with %s, without a lookup', async (_what, payload) => {
    const token = await sign(payload, 'patient-portal')
    expect(await getAuthenticatedPatient(requestWith(token))).toBeNull()
    expect(prisma.patient.findFirst).not.toHaveBeenCalled()
  })
})

describe('the patient’s session', () => {
  it('only lasts while the clinic is active and has its portal on', async () => {
    await getAuthenticatedPatient(requestWith(await createPatientToken(claims)))
    expect(prisma.patient.findFirst.mock.calls[0][0].where.hospital).toEqual({
      isActive: true,
      patientPortalEnabled: true,
    })
  })

  it('ends when the patient’s number is changed', async () => {
    prisma.patient.findFirst.mockResolvedValue({ id: 'p1', hospitalId: 'h1', phone: '9123456780' })
    expect(await getAuthenticatedPatient(requestWith(await createPatientToken(claims)))).toBeNull()
  })
})

describe('the patient’s cookie', () => {
  const secureOf = (change: (response: NextResponse) => void) => {
    const response = NextResponse.json({})
    change(response)
    return response.cookies.get('patient-portal-token')
  }
  afterEach(() => vi.unstubAllEnvs())

  it('is Secure exactly where the app is served over https', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXTAUTH_URL', 'https://clinic.example.com')
    expect(secureOf((r) => setPatientCookie(r, 't'))).toMatchObject({
      secure: true,
      httpOnly: true,
    })
    expect(secureOf(clearPatientCookie)?.secure).toBe(true)

    // A clinic on plain http in its own network: the browser would drop it.
    vi.stubEnv('NEXTAUTH_URL', 'http://192.168.1.10:3000')
    expect(secureOf((r) => setPatientCookie(r, 't'))?.secure).toBeFalsy()
    expect(secureOf(clearPatientCookie)?.secure).toBeFalsy()
  })

  it('is Secure in production when no address is set', () => {
    vi.stubEnv('NEXTAUTH_URL', '')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '')
    vi.stubEnv('NODE_ENV', 'production')
    expect(secureOf((r) => setPatientCookie(r, 't'))?.secure).toBe(true)
  })
})
