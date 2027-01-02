// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

// ── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(),
}))

vi.mock('@/lib/services/template.service', () => ({
  templateService: {
    validateTemplate: vi.fn(),
    createTemplate: vi.fn(),
    getTemplates: vi.fn(),
  },
}))

vi.mock('@/lib/services/sms.service', () => ({
  smsService: {
    sendSMS: vi.fn(),
    getSMSHistory: vi.fn(),
  },
}))

vi.mock('@/lib/services/email.service', () => ({
  emailService: {
    sendEmail: vi.fn(),
    sendWithTemplate: vi.fn(),
    getEmailHistory: vi.fn(),
  },
}))

// ── Imports (after mocks) ────────────────────────────────────────────────────

import {
  POST as templatesPOST,
  GET as templatesGET,
} from '@/app/api/communications/templates/route'
import { POST as smsPOST, GET as smsGET } from '@/app/api/communications/sms/route'
import { POST as emailPOST, GET as emailGET } from '@/app/api/communications/email/route'

import { requireAuthAndRole } from '@/lib/api-helpers'
import { templateService } from '@/lib/services/template.service'
import { smsService } from '@/lib/services/sms.service'
import { emailService } from '@/lib/services/email.service'
import { prisma } from '@/lib/prisma'

// ── Auth helpers ─────────────────────────────────────────────────────────────

function mockAuth(overrides: Record<string, unknown> = {}) {
  const defaults = {
    error: null,
    user: { id: 'u1', name: 'Admin', role: 'ADMIN' },
    hospitalId: 'h1',
  }
  vi.mocked(requireAuthAndRole).mockResolvedValue({ ...defaults, ...overrides } as any)
}

function mockAuthError() {
  vi.mocked(requireAuthAndRole).mockResolvedValue({
    error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
  } as any)
}

function makeReq(path: string, method = 'GET', body?: any): NextRequest {
  const url = `http://localhost${path}`
  const init: any = { method }
  if (body) {
    init.body = JSON.stringify(body)
    init.headers = { 'Content-Type': 'application/json' }
  }
  return new NextRequest(url, init)
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. POST /api/communications/templates
// ═════════════════════════════════════════════════════════════════════════════

describe('POST /api/communications/templates', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 401 when unauthenticated', async () => {
    mockAuthError()
    const res = await templatesPOST(
      makeReq('/api/communications/templates', 'POST', {
        name: 'T',
        category: 'GENERAL',
        channel: 'SMS',
        content: 'Hi',
      })
    )
    expect(res.status).toBe(401)
  })

  it('creates template when validation passes', async () => {
    mockAuth()
    vi.mocked(templateService.validateTemplate).mockReturnValue({
      isValid: true,
      errors: [],
      unknownVariables: [],
    })
    vi.mocked(templateService.createTemplate).mockResolvedValue({
      id: 't1',
      name: 'Reminder',
      category: 'APPOINTMENT',
      channel: 'SMS',
      content: 'Hello {{patientName}}',
    } as any)

    const res = await templatesPOST(
      makeReq('/api/communications/templates', 'POST', {
        name: 'Reminder',
        category: 'APPOINTMENT',
        channel: 'SMS',
        content: 'Hello {{patientName}}',
      })
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.id).toBe('t1')
    expect(templateService.createTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ hospitalId: 'h1', name: 'Reminder' })
    )
  })

  it('returns 400 when template validation fails', async () => {
    mockAuth()
    vi.mocked(templateService.validateTemplate).mockReturnValue({
      isValid: false,
      errors: ['Unknown variable {{badVar}}'],
      unknownVariables: ['badVar'],
    })

    const res = await templatesPOST(
      makeReq('/api/communications/templates', 'POST', {
        name: 'Bad',
        category: 'GENERAL',
        channel: 'SMS',
        content: 'Hello {{badVar}}',
      })
    )
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toBe('Template validation failed')
    expect(body.unknownVariables).toContain('badVar')
  })

  it('returns 500 for invalid category enum', async () => {
    mockAuth()
    const res = await templatesPOST(
      makeReq('/api/communications/templates', 'POST', {
        name: 'T',
        category: 'INVALID_CAT',
        channel: 'SMS',
        content: 'Hi',
      })
    )
    expect(res.status).toBe(500)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 2. GET /api/communications/templates
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/communications/templates', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 401 when unauthenticated', async () => {
    mockAuthError()
    const res = await templatesGET(makeReq('/api/communications/templates'))
    expect(res.status).toBe(401)
  })

  it('returns templates with count', async () => {
    mockAuth()
    const mockTemplates = [
      { id: 't1', name: 'Reminder', category: 'APPOINTMENT' },
      { id: 't2', name: 'Payment', category: 'PAYMENT' },
    ]
    vi.mocked(templateService.getTemplates).mockResolvedValue(mockTemplates as any)

    const res = await templatesGET(makeReq('/api/communications/templates'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data).toHaveLength(2)
    expect(body.count).toBe(2)
  })

  it('passes filters to service', async () => {
    mockAuth()
    vi.mocked(templateService.getTemplates).mockResolvedValue([])

    await templatesGET(
      makeReq('/api/communications/templates?category=PAYMENT&channel=EMAIL&isActive=true')
    )

    expect(templateService.getTemplates).toHaveBeenCalledWith('h1', {
      category: 'PAYMENT',
      channel: 'EMAIL',
      isActive: true,
    })
  })

  it('returns empty array when no templates exist', async () => {
    mockAuth()
    vi.mocked(templateService.getTemplates).mockResolvedValue([])

    const res = await templatesGET(makeReq('/api/communications/templates'))
    const body = await res.json()

    expect(body.data).toEqual([])
    expect(body.count).toBe(0)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 3. POST /api/communications/sms
// ═════════════════════════════════════════════════════════════════════════════

describe('POST /api/communications/sms', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 401 when unauthenticated', async () => {
    mockAuthError()
    const res = await smsPOST(
      makeReq('/api/communications/sms', 'POST', {
        phone: '9876543210',
        message: 'Hello',
      })
    )
    expect(res.status).toBe(401)
  })

  it('sends SMS successfully', async () => {
    mockAuth()
    vi.mocked(smsService.sendSMS).mockResolvedValue('sms1' as any)

    const res = await smsPOST(
      makeReq('/api/communications/sms', 'POST', {
        phone: '9876543210',
        message: 'Test message',
      })
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.smsLogId).toBe('sms1')
  })

  it('returns 400 for validation error (phone too short)', async () => {
    mockAuth()
    const res = await smsPOST(
      makeReq('/api/communications/sms', 'POST', {
        phone: '123',
        message: 'Hello',
      })
    )
    expect(res.status).toBe(400)
  })

  it('returns 400 for validation error (message too long)', async () => {
    mockAuth()
    const res = await smsPOST(
      makeReq('/api/communications/sms', 'POST', {
        phone: '9876543210',
        message: 'x'.repeat(501),
      })
    )
    expect(res.status).toBe(400)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 4. GET /api/communications/sms
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/communications/sms', () => {
  it('scopes history to the caller’s clinic and caps limit at 1000', async () => {
    mockAuth()
    vi.mocked(smsService.getSMSHistory).mockResolvedValue([])

    const res = await smsGET(makeReq('/api/communications/sms?limit=5000'))
    expect(res.status).toBe(400)
    expect(smsService.getSMSHistory).not.toHaveBeenCalled()

    await smsGET(makeReq('/api/communications/sms?from=2026-11-01'))
    expect(smsService.getSMSHistory).toHaveBeenCalledWith(
      expect.objectContaining({ hospitalId: 'h1', limit: 100, from: new Date('2026-11-01') })
    )
  })

  it('rejects a date that is not a date', async () => {
    mockAuth()
    const res = await smsGET(makeReq('/api/communications/sms?to=not-a-date'))
    expect(res.status).toBe(400)
  })
  beforeEach(() => vi.clearAllMocks())

  it('returns 401 when unauthenticated', async () => {
    mockAuthError()
    const res = await smsGET(makeReq('/api/communications/sms'))
    expect(res.status).toBe(401)
  })

  it('returns SMS history', async () => {
    mockAuth()
    const mockHistory = [{ id: 'sms1', phone: '9876543210', status: 'DELIVERED' }]
    vi.mocked(smsService.getSMSHistory).mockResolvedValue(mockHistory as any)

    const res = await smsGET(makeReq('/api/communications/sms'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data).toHaveLength(1)
  })

  it('passes filters to service', async () => {
    mockAuth()
    vi.mocked(smsService.getSMSHistory).mockResolvedValue([])

    await smsGET(makeReq('/api/communications/sms?status=DELIVERED&phone=9876543210&limit=50'))

    expect(smsService.getSMSHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        hospitalId: 'h1',
        status: 'DELIVERED',
        phone: '9876543210',
        limit: 50,
      })
    )
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 5. POST /api/communications/email
// ═════════════════════════════════════════════════════════════════════════════

describe('POST /api/communications/email', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 401 when unauthenticated', async () => {
    mockAuthError()
    const res = await emailPOST(
      makeReq('/api/communications/email', 'POST', {
        to: 'test@example.com',
        subject: 'Hi',
        body: 'Hello',
      })
    )
    expect(res.status).toBe(401)
  })

  it('sends email successfully', async () => {
    mockAuth()
    vi.mocked(emailService.sendEmail).mockResolvedValue('em1' as any)

    const res = await emailPOST(
      makeReq('/api/communications/email', 'POST', {
        to: 'patient@example.com',
        subject: 'Appointment Reminder',
        body: 'Your appointment is tomorrow.',
      })
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.emailLogId).toBe('em1')
  })

  it('sends email with template', async () => {
    mockAuth()
    vi.mocked(emailService.sendWithTemplate).mockResolvedValue('em2' as any)
    vi.mocked(prisma.communicationTemplate.findFirst).mockResolvedValue({ id: 't1' } as any)

    const res = await emailPOST(
      makeReq('/api/communications/email', 'POST', {
        to: 'patient@example.com',
        templateId: 't1',
        variables: { patientName: 'John' },
      })
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
  })

  describe('attachments', () => {
    const attachment = { filename: 'a.txt', content: 'Hello', contentType: 'text/plain' }
    const messages = {
      'a written email': { to: 'patient@example.com', subject: 's', body: 'b' },
      'an email from a template': { to: 'patient@example.com', templateId: 't1', variables: {} },
    }

    it.each(Object.entries(messages))('go with %s, ten at most', async (_what, message) => {
      mockAuth()
      vi.mocked(prisma.communicationTemplate.findFirst).mockResolvedValue({ id: 't1' } as any)
      const send = (attachments: any[]) =>
        emailPOST(makeReq('/api/communications/email', 'POST', { ...message, attachments }))

      expect((await send(Array(10).fill(attachment))).status).toBe(200)
      vi.clearAllMocks()
      mockAuth()
      expect((await send(Array(11).fill(attachment))).ok).toBe(false)
      expect(emailService.sendEmail).not.toHaveBeenCalled()
      expect(emailService.sendWithTemplate).not.toHaveBeenCalled()
    })

    it.each(Object.entries(messages))(
      'of %s are a name, a type and the content itself, and nothing else',
      async (_what, message) => {
        for (const wrong of [
          { filename: 'a.txt' },
          { ...attachment, path: 'a.txt' },
          { ...attachment, href: 'https://example.com/a.txt' },
          { ...attachment, content: { path: 'a.txt' } },
        ]) {
          mockAuth()
          const res = await emailPOST(
            makeReq('/api/communications/email', 'POST', { ...message, attachments: [wrong] })
          )
          expect(res.ok).toBe(false)
        }
        expect(emailService.sendEmail).not.toHaveBeenCalled()
        expect(emailService.sendWithTemplate).not.toHaveBeenCalled()
      }
    )
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 6. GET /api/communications/email
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/communications/email', () => {
  it('scopes history to the caller’s clinic and caps limit at 1000', async () => {
    mockAuth()
    vi.mocked(emailService.getEmailHistory).mockResolvedValue([])

    const res = await emailGET(makeReq('/api/communications/email?limit=5000'))
    expect(res.status).toBe(400)
    expect(emailService.getEmailHistory).not.toHaveBeenCalled()

    await emailGET(makeReq('/api/communications/email?from=2026-11-01'))
    expect(emailService.getEmailHistory).toHaveBeenCalledWith(
      expect.objectContaining({ hospitalId: 'h1', limit: 100, from: new Date('2026-11-01') })
    )
  })

  it('rejects a date that is not a date', async () => {
    mockAuth()
    const res = await emailGET(makeReq('/api/communications/email?to=not-a-date'))
    expect(res.status).toBe(400)
  })
  beforeEach(() => vi.clearAllMocks())

  it('returns 401 when unauthenticated', async () => {
    mockAuthError()
    const res = await emailGET(makeReq('/api/communications/email'))
    expect(res.status).toBe(401)
  })

  it('returns email history', async () => {
    mockAuth()
    const mockHistory = [{ id: 'em1', to: 'test@example.com', status: 'SENT' }]
    vi.mocked(emailService.getEmailHistory).mockResolvedValue(mockHistory as any)

    const res = await emailGET(makeReq('/api/communications/email'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data).toHaveLength(1)
  })

  it('passes filters to service', async () => {
    mockAuth()
    vi.mocked(emailService.getEmailHistory).mockResolvedValue([])

    await emailGET(makeReq('/api/communications/email?status=SENT&email=test@example.com&limit=25'))

    expect(emailService.getEmailHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        hospitalId: 'h1',
        status: 'SENT',
        email: 'test@example.com',
        limit: 25,
      })
    )
  })
})
