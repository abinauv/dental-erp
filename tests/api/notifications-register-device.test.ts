import { describe, it, expect, vi, beforeEach } from 'vitest'
import prisma from '@/tests/__mocks__/prisma'

const mockAuthFn = vi.hoisted(() => vi.fn())

// Route reads the web session via getServerSession (Better Auth).
vi.mock('@/lib/auth', () => ({ getServerSession: mockAuthFn }))
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))

const mod = await import('@/app/api/notifications/register-device/route')

function makePostRequest(body: any) {
  return new Request('http://localhost/api/notifications/register-device', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  }) as any
}

function makeDeleteRequest(token?: string) {
  const url = new URL('http://localhost/api/notifications/register-device')
  if (token) url.searchParams.set('token', token)
  return new Request(url.toString(), { method: 'DELETE' }) as any
}

describe('Push Device Registration API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue({
      user: { id: 'user-1', hospitalId: 'hospital-1' },
    })
    ;(prisma.pushDevice.findUnique as any).mockResolvedValue(null)
  })

  describe('POST /api/notifications/register-device', () => {
    it('registers a new device token', async () => {
      ;(prisma.pushDevice.create as any).mockResolvedValue({})

      const res = await mod.POST(
        makePostRequest({
          token: 'fcm-token-abc123',
          platform: 'web',
          deviceName: 'Chrome Desktop',
        })
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.success).toBe(true)
      expect(prisma.pushDevice.findUnique).toHaveBeenCalledWith({
        where: { token: 'fcm-token-abc123' },
        select: { id: true, hospitalId: true },
      })
      expect(prisma.pushDevice.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          token: 'fcm-token-abc123',
          platform: 'web',
          hospitalId: 'hospital-1',
          userId: 'user-1',
          isActive: true,
        }),
      })
    })

    it('refreshes a token already owned by this clinic', async () => {
      ;(prisma.pushDevice.findUnique as any).mockResolvedValue({
        id: 'pd1',
        hospitalId: 'hospital-1',
      })
      ;(prisma.pushDevice.update as any).mockResolvedValue({})

      const res = await mod.POST(
        makePostRequest({ token: 'fcm-token-same', platform: 'android', deviceName: 'Pixel' })
      )
      expect(res.status).toBe(200)
      expect(prisma.pushDevice.update).toHaveBeenCalledWith({
        where: { id: 'pd1' },
        data: expect.objectContaining({
          platform: 'android',
          userId: 'user-1',
          isActive: true,
        }),
      })
      expect(prisma.pushDevice.create).not.toHaveBeenCalled()
    })

    it('refuses to take over a token registered by another clinic', async () => {
      ;(prisma.pushDevice.findUnique as any).mockResolvedValue({
        id: 'pd-other',
        hospitalId: 'hospital-2',
      })

      const res = await mod.POST(makePostRequest({ token: 'fcm-token-abc123', platform: 'web' }))
      expect(res.status).toBe(409)
      expect(prisma.pushDevice.update).not.toHaveBeenCalled()
      expect(prisma.pushDevice.create).not.toHaveBeenCalled()
    })

    it('returns 401 when not authenticated', async () => {
      mockAuthFn.mockResolvedValue(null)
      const res = await mod.POST(makePostRequest({ token: 'tok', platform: 'web' }))
      expect(res.status).toBe(401)
    })

    it('returns 400 for invalid platform', async () => {
      const res = await mod.POST(makePostRequest({ token: 'tok', platform: 'windows' }))
      expect(res.status).toBe(400)
    })

    it('returns 400 when token is missing', async () => {
      const res = await mod.POST(makePostRequest({ platform: 'web' }))
      expect(res.status).toBe(400)
    })
  })

  describe('DELETE /api/notifications/register-device', () => {
    it('deactivates device by token', async () => {
      ;(prisma.pushDevice.updateMany as any).mockResolvedValue({ count: 1 })

      const res = await mod.DELETE(makeDeleteRequest('fcm-token-abc123'))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.success).toBe(true)
      expect(prisma.pushDevice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { token: 'fcm-token-abc123', userId: 'user-1' },
          data: { isActive: false },
        })
      )
    })

    it('returns 401 when not authenticated', async () => {
      mockAuthFn.mockResolvedValue(null)
      const res = await mod.DELETE(makeDeleteRequest('tok'))
      expect(res.status).toBe(401)
    })

    it('returns 400 when token query param missing', async () => {
      const res = await mod.DELETE(makeDeleteRequest())
      expect(res.status).toBe(400)
    })
  })
})
