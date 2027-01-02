// Whether a new clinic may sign up: the first one always, later ones only on a
// server set up to take them.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { prisma } from '../__mocks__/prisma'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

import { clinicSignupOpen } from '@/lib/clinic-signup'

const clinics = (exists: boolean) =>
  prisma.hospital.findFirst.mockResolvedValue(exists ? { id: 'h1' } : null)

describe('clinicSignupOpen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('CLINIC_SIGNUP', undefined)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('is open until the server has a clinic, then closed', async () => {
    clinics(false)
    expect(await clinicSignupOpen()).toBe(true)
    clinics(true)
    expect(await clinicSignupOpen()).toBe(false)
  })

  it('stays open with CLINIC_SIGNUP=open', async () => {
    clinics(true)
    vi.stubEnv('CLINIC_SIGNUP', ' Open ')
    expect(await clinicSignupOpen()).toBe(true)
  })

  it('refuses even the first clinic with CLINIC_SIGNUP=closed', async () => {
    clinics(false)
    vi.stubEnv('CLINIC_SIGNUP', 'closed')
    expect(await clinicSignupOpen()).toBe(false)
  })

  it('treats an empty or unknown setting like none', async () => {
    clinics(true)
    for (const value of ['', 'true', 'yes']) {
      vi.stubEnv('CLINIC_SIGNUP', value)
      expect(await clinicSignupOpen()).toBe(false)
    }
  })
})
