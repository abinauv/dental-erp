import { describe, it, expect, vi, beforeEach } from 'vitest'
import prisma from '@/tests/__mocks__/prisma'

const mockAuth = vi.hoisted(() => ({
  requireAuthAndRole: vi.fn(),
}))

vi.mock('@/lib/api-helpers', () => mockAuth)
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))

const securityModule = await import('@/app/api/settings/security/route')

function makeSecurityRequest(method: string, body?: any) {
  return new Request('http://localhost/api/settings/security', {
    method,
    ...(body
      ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }
      : {}),
  }) as any
}

describe('Settings Security API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.requireAuthAndRole.mockResolvedValue({
      error: null,
      hospitalId: 'hospital-1',
      session: { user: { id: 'user-1', role: 'ADMIN' } },
    })
  })

  // ─── GET /api/settings/security ───────────────────
  describe('GET /api/settings/security', () => {
    it('returns security settings parsed from JSON', async () => {
      ;(prisma.setting.findMany as any).mockResolvedValue([
        { key: 'passwordMinLength', value: '8', category: 'security' },
        { key: 'passwordRequireNumbers', value: 'false', category: 'security' },
      ])

      const res = await securityModule.GET(makeSecurityRequest('GET'))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.success).toBe(true)
      expect(body.data.passwordMinLength).toBe(8)
      expect(body.data.passwordRequireNumbers).toBe(false)
      const { where } = (prisma.setting.findMany as any).mock.calls[0][0]
      expect(where.key.in).toHaveLength(5)
      expect(where.key.in.every((key: string) => key.startsWith('password'))).toBe(true)
      expect(where.key.in).not.toContain('passwordExpiryDays')
    })

    it('returns empty object when no security settings exist', async () => {
      ;(prisma.setting.findMany as any).mockResolvedValue([])

      const res = await securityModule.GET(makeSecurityRequest('GET'))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.data).toEqual({})
    })

    it('returns 401 when not ADMIN', async () => {
      mockAuth.requireAuthAndRole.mockResolvedValue({
        error: Response.json({ error: 'Forbidden' }, { status: 403 }),
        hospitalId: null,
      })

      const res = await securityModule.GET(makeSecurityRequest('GET'))
      expect(res.status).toBe(403)
    })
  })

  // ─── POST /api/settings/security ──────────────────
  describe('POST /api/settings/security', () => {
    it('updates security settings via upsert', async () => {
      ;(prisma.setting.upsert as any).mockResolvedValue({})

      const res = await securityModule.POST(
        makeSecurityRequest('POST', {
          passwordMinLength: 10,
          passwordRequireNumbers: true,
        })
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.success).toBe(true)
      expect(prisma.setting.upsert).toHaveBeenCalledTimes(2)
    })

    it('validates min/max constraints', async () => {
      const res = await securityModule.POST(
        makeSecurityRequest('POST', {
          passwordMinLength: 2, // min is 6
        })
      )
      expect(res.status).toBe(500) // Zod throws, caught by catch block
    })

    it('leaves alone what earlier versions saved and never used', async () => {
      const res = await securityModule.POST(
        makeSecurityRequest('POST', {
          passwordExpiryDays: 90,
          sessionTimeoutMinutes: 60,
          maxLoginAttempts: 5,
          lockoutDurationMinutes: 30,
          requireTwoFactor: true,
          allowedIPs: '10.0.0.1',
          blockedIPs: '',
        })
      )
      expect(res.status).toBe(200)
      expect(prisma.setting.upsert).not.toHaveBeenCalled()
    })
  })
})
