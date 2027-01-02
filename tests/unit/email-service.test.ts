import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock nodemailer
vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      verify: vi.fn().mockResolvedValue(true),
      sendMail: vi.fn().mockResolvedValue({ messageId: 'msg-123' }),
    })),
  },
}))

// Mock prisma
vi.mock('@/lib/prisma', () => {
  const mock = {
    setting: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    emailLog: {
      create: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
    },
    patientCommunicationPreference: {
      findUnique: vi.fn(),
    },
    communicationTemplate: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
  }
  return { default: mock, prisma: mock }
})

import prisma from '@/lib/prisma'

let emailServiceModule: any

beforeEach(async () => {
  vi.clearAllMocks()
  vi.resetModules()
  emailServiceModule = await import('@/lib/services/email.service')
})

// ---------------------------------------------------------------------------
// Email Validation (via sendEmail)
// ---------------------------------------------------------------------------

describe('EmailService - Email Validation', () => {
  it('rejects invalid email address', async () => {
    const { emailService } = emailServiceModule

    await expect(
      emailService.sendEmail({ to: 'not-an-email', subject: 'Test', body: 'Hi' })
    ).rejects.toThrow('Invalid email address')
  })

  it('rejects email without domain', async () => {
    const { emailService } = emailServiceModule

    await expect(
      emailService.sendEmail({ to: 'user@', subject: 'Test', body: 'Hi' })
    ).rejects.toThrow('Invalid email address')
  })

  it('rejects email without @', async () => {
    const { emailService } = emailServiceModule

    await expect(
      emailService.sendEmail({ to: 'user.example.com', subject: 'Test', body: 'Hi' })
    ).rejects.toThrow('Invalid email address')
  })
})

// ---------------------------------------------------------------------------
// Patient Communication Preferences
// ---------------------------------------------------------------------------

describe('EmailService - Communication Preferences', () => {
  it('rejects when patient has disabled email', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.patientCommunicationPreference.findUnique).mockResolvedValue({
      emailEnabled: false,
    } as any)

    await expect(
      emailService.sendEmail({
        to: 'test@example.com',
        subject: 'Test',
        body: 'Hi',
        patientId: 'pat-1',
      })
    ).rejects.toThrow('disabled email')
  })

  // Nothing creates preference records, so this is every patient: they get
  // the defaults (email on). Treating a missing record as "off" failed every
  // email sent for a patient, including the automated reminders.
  it('sends to a patient without a preferences record', async () => {
    const { emailService } = emailServiceModule
    vi.mocked(prisma.patientCommunicationPreference.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.emailLog.create).mockResolvedValue({ id: 'email-1' } as any)

    const id = await emailService.sendEmail({
      hospitalId: 'hosp-1',
      to: 'test@example.com',
      subject: 'Reminder',
      body: 'Hi',
      patientId: 'pat-1',
      scheduledFor: new Date(Date.now() + 3600_000),
    })

    expect(id).toBe('email-1')
    expect(prisma.emailLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ patientId: 'pat-1' }) })
    )
  })
})

// ---------------------------------------------------------------------------
// Email Logging
// ---------------------------------------------------------------------------

describe('EmailService - Email Logging', () => {
  it('creates PENDING log for scheduled email', async () => {
    const { emailService } = emailServiceModule

    // Must always be in the future — a hardcoded literal turns this into a
    // time bomb that starts sending immediately once the date passes.
    const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    vi.mocked(prisma.emailLog.create).mockResolvedValue({ id: 'email-1' } as any)

    const result = await emailService.sendEmail({
      to: 'test@example.com',
      subject: 'Scheduled',
      body: 'Hello',
      scheduledFor: futureDate,
    })

    expect(result).toBe('email-1')
    expect(prisma.emailLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PENDING',
          scheduledFor: futureDate,
        }),
      })
    )
  })

  it('creates QUEUED log for immediate email', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.emailLog.create).mockResolvedValue({ id: 'email-1' } as any)
    vi.mocked(prisma.setting.findMany).mockResolvedValue([])

    try {
      await emailService.sendEmail({
        to: 'test@example.com',
        subject: 'Now',
        body: 'Hello',
      })
    } catch (e) {
      // Expected to fail at SMTP config
    }

    expect(prisma.emailLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'QUEUED',
          email: 'test@example.com',
        }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// Email History
// ---------------------------------------------------------------------------

describe('EmailService - getEmailHistory', () => {
  it('always scopes history to one clinic', async () => {
    const { emailService } = emailServiceModule
    vi.mocked(prisma.emailLog.findMany).mockResolvedValue([])

    await emailService.getEmailHistory({ hospitalId: 'hosp-1' })

    expect(prisma.emailLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ hospitalId: 'hosp-1' }) })
    )
  })
  it('queries with correct filters', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.emailLog.findMany).mockResolvedValue([])

    await emailService.getEmailHistory({
      hospitalId: 'hosp-1',
      patientId: 'pat-1',
      status: 'SENT',
      limit: 50,
    })

    expect(prisma.emailLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          patientId: 'pat-1',
          status: 'SENT',
        }),
        take: 50,
        orderBy: { createdAt: 'desc' },
      })
    )
  })

  it('defaults limit to 100', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.emailLog.findMany).mockResolvedValue([])

    await emailService.getEmailHistory({ hospitalId: 'hosp-1' })

    expect(prisma.emailLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }))
  })

  it('supports date range filters', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.emailLog.findMany).mockResolvedValue([])
    const from = new Date('2026-01-01')
    const to = new Date('2026-01-31')

    await emailService.getEmailHistory({ hospitalId: 'hosp-1', from, to })

    expect(prisma.emailLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: { gte: from, lte: to },
        }),
      })
    )
  })
})

// ---------------------------------------------------------------------------
// Track Email Open
// ---------------------------------------------------------------------------

describe('EmailService - trackEmailOpen', () => {
  it('updates email log with openedAt timestamp', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.emailLog.update).mockResolvedValue({} as any)

    await emailService.trackEmailOpen('email-1')

    expect(prisma.emailLog.update).toHaveBeenCalledWith({
      where: { id: 'email-1' },
      data: { openedAt: expect.any(Date) },
    })
  })
})

// ---------------------------------------------------------------------------
// Generate Email HTML
// ---------------------------------------------------------------------------

describe('EmailService - generateEmailHTML', () => {
  it('wraps content in HTML template', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.setting.findFirst).mockResolvedValue(null)

    const html = await emailService.generateEmailHTML('<p>Hello World</p>', 'h1')

    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('<p>Hello World</p>')
    expect(html).toContain('Your Dental Clinic')
    expect(html).toContain('automated email')
  })

  it('includes email signature from settings', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.setting.findFirst).mockResolvedValue({
      value: '<p>Best regards, The Team</p>',
    } as any)

    const html = await emailService.generateEmailHTML('<p>Content</p>', 'h1')

    expect(html).toContain('Best regards, The Team')
    // Every clinic has its own; another clinic's must not be picked up.
    expect(prisma.setting.findFirst).toHaveBeenLastCalledWith({
      where: { hospitalId: 'h1', key: 'email.signature' },
    })
  })

  it('handles empty content', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.setting.findFirst).mockResolvedValue(null)

    const html = await emailService.generateEmailHTML('', 'h1')

    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('class="content"')
  })
})

// ---------------------------------------------------------------------------
// Send With Template
// ---------------------------------------------------------------------------

describe('EmailService - sendWithTemplate', () => {
  it('only uses a template from the caller’s clinic', async () => {
    const { emailService } = emailServiceModule
    vi.mocked(prisma.communicationTemplate.findFirst).mockResolvedValue(null)

    await expect(
      emailService.sendWithTemplate('hosp-1', 'test@example.com', 'tpl-of-another-clinic', {})
    ).rejects.toThrow('Template not found')
    expect(prisma.communicationTemplate.findFirst).toHaveBeenCalledWith({
      where: { id: 'tpl-of-another-clinic', hospitalId: 'hosp-1' },
    })
  })

  it('throws for non-existent template', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.communicationTemplate.findFirst).mockResolvedValue(null)

    await expect(
      emailService.sendWithTemplate('hosp-1', 'test@example.com', 'tpl-missing', {})
    ).rejects.toThrow('Template not found')
  })

  it('throws for inactive template', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.communicationTemplate.findFirst).mockResolvedValue({
      id: 'tpl-1',
      isActive: false,
      channel: 'EMAIL',
      content: 'Test',
    } as any)

    await expect(
      emailService.sendWithTemplate('hosp-1', 'test@example.com', 'tpl-1', {})
    ).rejects.toThrow('Template not found')
  })

  it('throws for non-email template', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.communicationTemplate.findFirst).mockResolvedValue({
      id: 'tpl-1',
      isActive: true,
      channel: 'SMS',
      content: 'Test',
    } as any)

    await expect(
      emailService.sendWithTemplate('hosp-1', 'test@example.com', 'tpl-1', {})
    ).rejects.toThrow('not for email')
  })

  it('replaces variables in subject and body', async () => {
    const { emailService } = emailServiceModule

    vi.mocked(prisma.communicationTemplate.findFirst).mockResolvedValue({
      id: 'tpl-1',
      isActive: true,
      channel: 'EMAIL',
      subject: 'Appointment for {{patientName}}',
      content: 'Dear {{patientName}}, your appointment is on {{appointmentDate}}',
    } as any)

    // Will create email log then fail at SMTP
    vi.mocked(prisma.emailLog.create).mockResolvedValue({ id: 'email-1' } as any)
    vi.mocked(prisma.setting.findMany).mockResolvedValue([])

    try {
      await emailService.sendWithTemplate('hosp-1', 'test@example.com', 'tpl-1', {
        patientName: 'Rahul',
        appointmentDate: '25-Jan-2026',
      })
    } catch (e) {
      // Expected to fail at SMTP
    }

    // Verify template variables were replaced in the call to sendEmail → emailLog.create
    expect(prisma.emailLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hospitalId: 'hosp-1',
          subject: 'Appointment for Rahul',
          body: 'Dear Rahul, your appointment is on 25-Jan-2026',
        }),
      })
    )
  })

  it('escapes the values in the body, which is HTML, and not in the subject', async () => {
    const { emailService } = emailServiceModule
    vi.mocked(prisma.communicationTemplate.findFirst).mockResolvedValue({
      id: 'tpl-1',
      isActive: true,
      channel: 'EMAIL',
      subject: 'For {{patientName}}',
      content: '<p>Dear {{ patientName }}, {{note}} {{missing}}</p>',
    } as any)
    vi.mocked(prisma.emailLog.create).mockResolvedValue({ id: 'email-1' } as any)
    vi.mocked(prisma.setting.findMany).mockResolvedValue([])

    await emailService
      .sendWithTemplate('hosp-1', 'test@example.com', 'tpl-1', {
        patientName: 'A <b>B</b> & Co',
        note: "$& $'",
      })
      .catch(() => {}) // No mail server here; the log row is what counts.

    expect(vi.mocked(prisma.emailLog.create).mock.calls[0][0].data).toMatchObject({
      subject: 'For A <b>B</b> & Co',
      body: '<p>Dear A &lt;b&gt;B&lt;/b&gt; &amp; Co, $&amp; $&#039; {{missing}}</p>',
    })
  })
})
