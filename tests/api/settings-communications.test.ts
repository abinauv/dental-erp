import { describe, it, expect, vi, beforeEach } from 'vitest'
import prisma from '@/tests/__mocks__/prisma'

const mockAuth = vi.hoisted(() => ({
  requireAuthAndRole: vi.fn(),
}))

vi.mock('@/lib/api-helpers', () => mockAuth)
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))

const mod = await import('@/app/api/settings/communications/route')

function makeGetRequest() {
  return new Request('http://localhost/api/settings/communications') as any
}

function makePostRequest(body: any) {
  return new Request('http://localhost/api/settings/communications', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  }) as any
}

/** The clinic's saved settings, one row per key. */
function saved(settings: Record<string, unknown>) {
  ;(prisma.setting.findMany as any).mockResolvedValue(
    Object.entries(settings).map(([key, value]) => ({
      key,
      value: typeof value === 'string' ? value : JSON.stringify(value),
    }))
  )
}

/** What a POST wrote, by key. */
function written(): Record<string, string> {
  return Object.fromEntries(
    (prisma.setting.upsert as any).mock.calls.map(([{ where, update, create }]: any) => {
      expect(where.hospitalId_key.hospitalId).toBe('hospital-1')
      expect(create.hospitalId).toBe('hospital-1')
      expect(create.value).toBe(update.value)
      return [where.hospitalId_key.key, update.value]
    })
  )
}

describe('Settings Communications API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.requireAuthAndRole.mockResolvedValue({
      error: null,
      hospitalId: 'hospital-1',
      session: { user: { id: 'user-1', role: 'ADMIN' } },
    })
    saved({})
    ;(prisma.setting.upsert as any).mockResolvedValue({})
  })

  it('is for admins only, to read and to save', async () => {
    mockAuth.requireAuthAndRole.mockImplementation(async (roles?: string[]) =>
      roles?.length === 1 && roles[0] === 'ADMIN'
        ? { error: Response.json({ error: 'Forbidden' }, { status: 403 }), hospitalId: null }
        : { error: null, hospitalId: 'hospital-1' }
    )
    expect((await mod.GET(makeGetRequest())).status).toBe(403)
    expect((await mod.POST(makePostRequest({ type: 'sms', settings: {} }))).status).toBe(403)
  })

  describe('GET /api/settings/communications', () => {
    it('returns organized settings from JSON records', async () => {
      saved({
        sms_settings: { gateway: 'TWILIO', senderId: 'CLINIC' },
        email_settings: { smtp_host: 'smtp.test.com' },
        reviews_settings: { google_review_url: 'https://g.co/review' },
      })

      const res = await mod.GET(makeGetRequest())
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.sms.gateway).toBe('TWILIO')
      expect(body.email.smtp_host).toBe('smtp.test.com')
      expect(body.reviews.google_review_url).toBe('https://g.co/review')
      expect((prisma.setting.findMany as any).mock.calls[0][0].where.hospitalId).toBe('hospital-1')
    })

    it('falls back to individual settings when no JSON record', async () => {
      saved({
        'sms.gateway': 'MSG91',
        'email.smtp.host': 'smtp.example.com',
        'email.from.name': 'Clinic',
      })

      const res = await mod.GET(makeGetRequest())
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.sms.gateway).toBe('MSG91')
      expect(body.email).toMatchObject({ smtp_host: 'smtp.example.com', from_name: 'Clinic' })
      expect(body.reviews).toEqual({})
    })

    it('says that a key or password is saved, and never what it is', async () => {
      const singles = { 'sms.apiKey': 'saved-secret-1', 'email.smtp.password': 'saved-secret-2' }
      // With and without the whole form; older saves hold the secrets in it too.
      for (const forms of [
        {},
        {
          sms_settings: { gateway: 'MSG91', apiKey: 'saved-secret-1' },
          email_settings: { smtp_host: 'smtp.test.com', smtp_password: 'saved-secret-2' },
        },
      ]) {
        saved({ ...singles, ...forms })
        const body = await (await mod.GET(makeGetRequest())).json()
        expect(body.sms.apiKey_set).toBe(true)
        expect(body.email.smtp_password_set).toBe(true)
        expect(JSON.stringify(body)).not.toContain('saved-secret')
        expect(body.sms).not.toHaveProperty('apiKey')
        expect(body.email).not.toHaveProperty('smtp_password')
      }
    })

    it('says when none is saved', async () => {
      saved({ 'email.smtp.password': '' })
      const body = await (await mod.GET(makeGetRequest())).json()
      expect(body.sms.apiKey_set).toBe(false)
      expect(body.email.smtp_password_set).toBe(false)
    })

    it('returns 401 when not authenticated', async () => {
      mockAuth.requireAuthAndRole.mockResolvedValue({
        error: Response.json({ error: 'Unauthorized' }, { status: 401 }),
        hospitalId: null,
      })
      const res = await mod.GET(makeGetRequest())
      expect(res.status).toBe(401)
    })
  })

  describe('POST /api/settings/communications', () => {
    const sms = { gateway: 'TWILIO', senderId: 'CLINIC', enabled: true }
    const email = { smtp_host: 'smtp.test.com', smtp_port: '587', smtp_user: 'clinic' }
    const savedMail = {
      'email.smtp.host': 'smtp.test.com',
      'email.smtp.user': 'clinic',
      'email.smtp.password': 'saved-secret',
    }

    it('saves SMS settings with upsert', async () => {
      const res = await mod.POST(
        makePostRequest({ type: 'sms', settings: { ...sms, apiKey: 'new-key' } })
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.success).toBe(true)
      expect(body.message).toContain('SMS')
      expect(written()).toMatchObject({
        'sms.gateway': 'TWILIO',
        'sms.senderId': 'CLINIC',
        'sms.enabled': 'true',
        'sms.apiKey': 'new-key',
      })
    })

    it('saves email settings', async () => {
      const res = await mod.POST(
        makePostRequest({
          type: 'email',
          settings: { ...email, smtp_password: 'new-password', from_name: 'Clinic' },
        })
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.message).toContain('EMAIL')
      expect(written()).toMatchObject({
        'email.smtp.host': 'smtp.test.com',
        'email.smtp.port': '587',
        'email.smtp.password': 'new-password',
        'email.from.name': 'Clinic',
      })
    })

    it('saves reviews settings', async () => {
      const res = await mod.POST(
        makePostRequest({
          type: 'reviews',
          settings: { google_review_url: 'https://g.co/review', auto_review_requests: true },
        })
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.message).toContain('REVIEWS')
      expect(written()).toMatchObject({
        google_review_url: 'https://g.co/review',
        auto_review_requests: 'true',
      })
    })

    it('saves the whole form without its secrets', async () => {
      await mod.POST(makePostRequest({ type: 'sms', settings: { ...sms, apiKey: 'new-key' } }))
      await mod.POST(
        makePostRequest({ type: 'email', settings: { ...email, smtp_password: 'new-password' } })
      )
      const { sms_settings, email_settings } = written()
      expect(JSON.parse(sms_settings)).toMatchObject({ gateway: 'TWILIO' })
      expect(JSON.parse(email_settings)).toMatchObject({ smtp_host: 'smtp.test.com' })
      expect(sms_settings + email_settings).not.toContain('new-')
    })

    it('saves everything in one transaction', async () => {
      await mod.POST(makePostRequest({ type: 'email', settings: email }))
      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
      expect((prisma.$transaction as any).mock.calls[0][0]).toHaveLength(
        (prisma.setting.upsert as any).mock.calls.length
      )
    })

    it('keeps the saved key or password when the field is blank or left out', async () => {
      saved({ ...savedMail, 'sms.apiKey': 'saved-secret' })
      for (const blank of [{}, { apiKey: '' }]) {
        const settings = { ...sms, ...blank }
        expect((await mod.POST(makePostRequest({ type: 'sms', settings }))).status).toBe(200)
      }
      for (const blank of [{}, { smtp_password: '' }]) {
        const settings = { ...email, smtp_port: 465, ...blank }
        expect((await mod.POST(makePostRequest({ type: 'email', settings }))).status).toBe(200)
      }
      expect(written()).not.toHaveProperty('sms.apiKey')
      expect(written()).not.toHaveProperty('email.smtp.password')
      expect(written()['email.smtp.port']).toBe('465')
    })

    it.each([{ smtp_host: 'mail.elsewhere.example' }, { smtp_user: 'someone-else' }])(
      'asks for the password again when the server or the username changes: %j',
      async (change) => {
        saved(savedMail)
        const settings = { ...email, ...change }

        const res = await mod.POST(makePostRequest({ type: 'email', settings }))
        expect(res.status).toBe(400)
        expect((await res.json()).code).toBe('SMTP_PASSWORD_REQUIRED')
        expect(prisma.setting.upsert).not.toHaveBeenCalled()

        const withPassword = { ...settings, smtp_password: 'new-password' }
        const again = await mod.POST(makePostRequest({ type: 'email', settings: withPassword }))
        expect(again.status).toBe(200)
        expect(written()['email.smtp.password']).toBe('new-password')
      }
    )

    it('does not ask when only the spelling of the server changes, or none was saved', async () => {
      saved(savedMail)
      const settings = { ...email, smtp_host: 'SMTP.Test.com' }
      expect((await mod.POST(makePostRequest({ type: 'email', settings }))).status).toBe(200)
      saved({ 'email.smtp.host': 'old.example', 'email.smtp.user': '' })
      expect((await mod.POST(makePostRequest({ type: 'email', settings }))).status).toBe(200)
    })

    it('forgets the password when the server is cleared', async () => {
      saved(savedMail)
      const res = await mod.POST(
        makePostRequest({ type: 'email', settings: { ...email, smtp_host: '' } })
      )
      expect(res.status).toBe(200)
      expect(written()['email.smtp.password']).toBe('')
    })

    it.each([
      ['sms', { gateway: 'UNKNOWN' }],
      ['sms', { ...sms, senderId: { a: 1 } }],
      ['email', { ...email, smtp_port: '70000' }],
      ['email', { ...email, smtp_port: 'abc' }],
      ['reviews', { google_review_url: 'javascript:void(0)' }],
      ['reviews', { google_review_url: 'g.co/review' }],
    ])('returns 400 for %s settings it cannot use: %j', async (type, settings) => {
      const res = await mod.POST(makePostRequest({ type, settings }))
      expect(res.status).toBe(400)
      expect(prisma.setting.upsert).not.toHaveBeenCalled()
    })

    it('returns 400 when type or settings missing', async () => {
      const res = await mod.POST(makePostRequest({ type: 'sms' }))
      expect(res.status).toBe(400)
    })

    it('returns 400 for invalid type', async () => {
      const res = await mod.POST(makePostRequest({ type: 'invalid', settings: {} }))
      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toContain("'sms', 'email', or 'reviews'")
    })

    it('returns 401 when not authenticated', async () => {
      mockAuth.requireAuthAndRole.mockResolvedValue({
        error: Response.json({ error: 'Unauthorized' }, { status: 401 }),
        hospitalId: null,
      })
      const res = await mod.POST(makePostRequest({ type: 'sms', settings: {} }))
      expect(res.status).toBe(401)
    })
  })
})
