// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))
vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(),
}))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 1, retryAfterMs: 0 }),
  getClientIp: vi.fn(() => 'test-ip'),
}))
vi.mock('@/lib/ai/openrouter', () => ({
  complete: vi.fn(),
  streamResponse: vi.fn(),
  extractJSON: vi.fn((text: string) => text),
}))
vi.mock('@/lib/ai/models', () => ({
  getModelByTier: vi.fn().mockReturnValue({
    model: 'google/gemini-2.5-pro',
    maxTokens: 4096,
    temperature: 0.7,
  }),
  SKILL_MODEL_MAP: {},
  AI_MODELS: {},
}))

import { buildContext, serializeContext } from '@/lib/ai/context-builder'
import { sanitizeForAI } from '@/lib/ai/privacy'
import { POST as commandPOST } from '@/app/api/ai/command/route'
import { POST as chatPOST } from '@/app/api/ai/chat/route'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { complete, streamResponse } from '@/lib/ai/openrouter'
import { prisma } from '@/lib/prisma'
import { resetPrismaMocks } from '../__mocks__/prisma'

const BASE_PARAMS = {
  hospitalId: 'hosp-001',
  userId: 'user-001',
  userName: 'Dr. Smith',
  userRole: 'DOCTOR',
  hospitalName: 'Bright Smile Dental',
  hospitalPlan: 'PROFESSIONAL',
}

const PATIENT = {
  id: 'pat-001',
  patientId: 'PAT-2025-001',
  firstName: 'Ramesh',
  lastName: 'Kumar',
  age: 45,
  gender: 'Male',
  hospitalId: 'hosp-001',
  medicalHistory: {
    drugAllergies: 'Penicillin',
    hasDiabetes: true,
    diabetesType: 'Type 2',
    hasHypertension: true,
    hasHeartDisease: true,
    hasHepatitis: true,
    hepatitisType: 'B',
    hasHiv: true,
    hasEpilepsy: true,
    isPregnant: true,
    pregnancyWeeks: 24,
    hasBleedingDisorder: true,
    currentMedications: 'Metformin 500mg',
  },
  treatmentPlans: [{ title: 'Root Canal #14', status: 'IN_PROGRESS' }],
  appointments: [
    {
      scheduledDate: new Date('2025-12-10T09:00:00Z'),
      appointmentType: 'Follow-up',
      status: 'COMPLETED',
    },
  ],
  invoices: [{ balanceAmount: 1500 }],
}

const PHI_MARKERS = [
  'Penicillin',
  'Metformin',
  'HIV',
  'Pregnant',
  'Diabetes',
  'Hypertension',
  'Ramesh',
  'Kumar',
  'PAT-2025-001',
  'Root Canal',
  'Outstanding balance',
]

function mockAuth() {
  vi.mocked(requireAuthAndRole).mockResolvedValue({
    error: null,
    user: { id: 'user-001', name: 'Dr. Smith', role: 'DOCTOR' },
    hospitalId: 'hosp-001',
  } as any)
}

function allPromptText(mockFn: any): string {
  return mockFn.mock.calls
    .flatMap((call: any[]) => call[0] || [])
    .map((m: any) => `${m.role}: ${m.content}`)
    .join('\n')
}

beforeEach(() => {
  resetPrismaMocks()
  vi.clearAllMocks()
  mockAuth()
  delete process.env.AI_PHI_CONSENT
  vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
    name: 'Bright Smile Dental',
    plan: 'PROFESSIONAL',
  } as any)
  vi.mocked(prisma.patient.findUnique).mockResolvedValue(PATIENT as any)
  vi.mocked(prisma.patientRiskScore.findFirst).mockResolvedValue({ overallScore: 72 } as any)
  vi.mocked(prisma.aISkillExecution.create).mockResolvedValue({ id: 'exec-1' } as any)
  vi.mocked(prisma.aIConversation.create).mockResolvedValue({ id: 'conv-1' } as any)
  vi.mocked(prisma.auditLog.create).mockResolvedValue({ id: 'audit-1' } as any)
})

afterEach(() => {
  delete process.env.AI_PHI_CONSENT
})

describe('AI context privacy mode', () => {
  it('withholds patient context by default without querying medical data', async () => {
    const ctx = await buildContext({ ...BASE_PARAMS, patientId: 'pat-001' })

    expect(ctx.patient).toBeUndefined()
    expect(ctx.patientContextWithheld).toBe(true)
    expect(prisma.patient.findUnique).not.toHaveBeenCalled()
    expect(prisma.patientRiskScore.findFirst).not.toHaveBeenCalled()

    const serialized = serializeContext(ctx)
    for (const marker of PHI_MARKERS) {
      expect(serialized).not.toContain(marker)
    }
    expect(serialized).toContain('withheld')
  })

  it('includes patient context only with explicit consent', async () => {
    const ctx = await buildContext({
      ...BASE_PARAMS,
      patientId: 'pat-001',
      phiConsent: true,
    })

    expect(prisma.patient.findUnique).toHaveBeenCalled()
    expect(ctx.patient).toBeDefined()
    expect(ctx.patient!.medicalFlags).toContain('Allergy: Penicillin')
    expect(ctx.patient!.currentMedications).toBe('Metformin 500mg')

    const serialized = serializeContext(ctx)
    expect(serialized).toContain('Penicillin')
    expect(serialized).toContain('Metformin')
  })

  it('redacts a hand-built context object unless it is marked consented', () => {
    const ctx = {
      hospital: { id: 'hosp-001', name: 'Bright Smile Dental', plan: 'PROFESSIONAL' },
      user: { id: 'user-001', name: 'Dr. Smith', role: 'DOCTOR' },
      patient: {
        id: 'pat-001',
        patientId: 'PAT-2025-001',
        name: 'Ramesh Kumar',
        age: 45,
        gender: 'Male',
        medicalFlags: ['Allergy: Penicillin', 'HIV+'],
        currentMedications: 'Metformin 500mg',
        outstandingBalance: 1500,
        treatmentPlans: [{ title: 'Root Canal #14', status: 'IN_PROGRESS' }],
        recentVisits: [],
        riskScore: 72,
      },
    }

    const serialized = serializeContext(ctx as any)
    for (const marker of PHI_MARKERS) {
      expect(serialized).not.toContain(marker)
    }

    const consented = serializeContext({ ...ctx, phiConsent: true } as any)
    expect(consented).toContain('Penicillin')
    expect(consented).toContain('Metformin')
  })

  it('sanitizes PHI-bearing action results before echoing them into a prompt', () => {
    const sanitized = sanitizeForAI({
      success: true,
      summary: {
        name: 'Ramesh Kumar',
        medicalFlags: ['Allergy: Penicillin'],
        currentMedications: 'Metformin 500mg',
      },
    })
    expect(JSON.stringify(sanitized)).not.toContain('Penicillin')
    expect(JSON.stringify(sanitized)).not.toContain('Metformin')
    expect(sanitized.summary.medicalFlags).toBe('[REDACTED]')
    expect(sanitized.summary.currentMedications).toBe('[REDACTED]')
  })
})

describe('AI route prompts do not leak PHI without consent', () => {
  it('command route sends no PHI to the provider by default', async () => {
    vi.mocked(complete)
      .mockResolvedValueOnce({
        content: JSON.stringify({
          intent: 'general',
          params: {},
          summary: 'General question',
          requiresApproval: false,
        }),
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        model: 'test',
      } as any)
      .mockResolvedValueOnce({
        content: 'Here is some general guidance.',
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        model: 'test',
      } as any)

    const res = await commandPOST(
      new Request('http://localhost/api/ai/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: 'summarize this patient', patientId: 'pat-001' }),
      })
    )
    expect(res.status).toBe(200)

    const promptText = allPromptText(vi.mocked(complete))
    for (const marker of PHI_MARKERS) {
      expect(promptText).not.toContain(marker)
    }
    expect(prisma.patient.findUnique).not.toHaveBeenCalled()
  })

  it('requires deployment consent even when the request opts in without it', async () => {
    vi.mocked(complete)
      .mockResolvedValueOnce({
        content: JSON.stringify({ intent: 'general', params: {}, summary: 'x' }),
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        model: 'test',
      } as any)
      .mockResolvedValueOnce({
        content: 'General answer',
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        model: 'test',
      } as any)

    await commandPOST(
      new Request('http://localhost/api/ai/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command: 'summarize this patient',
          patientId: 'pat-001',
          phiConsent: true,
        }),
      })
    )

    const promptText = allPromptText(vi.mocked(complete))
    expect(promptText).not.toContain('Penicillin')
    expect(promptText).not.toContain('Metformin')
  })

  it('includes PHI only when AI_PHI_CONSENT=true and request opts in', async () => {
    process.env.AI_PHI_CONSENT = 'true'
    vi.mocked(complete)
      .mockResolvedValueOnce({
        content: JSON.stringify({ intent: 'general', params: {}, summary: 'x' }),
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        model: 'test',
      } as any)
      .mockResolvedValueOnce({
        content: 'General answer',
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        model: 'test',
      } as any)

    const res = await commandPOST(
      new Request('http://localhost/api/ai/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command: 'summarize this patient',
          patientId: 'pat-001',
          phiConsent: true,
        }),
      })
    )
    expect(res.status).toBe(200)

    const promptText = allPromptText(vi.mocked(complete))
    expect(promptText).toContain('Penicillin')
    expect(promptText).toContain('Metformin')
  })

  it('chat intent detection prompt carries no PHI without consent', async () => {
    vi.mocked(complete).mockResolvedValue({
      content: JSON.stringify({ action: 'none', complexity: 'simple' }),
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
      model: 'test',
    } as any)
    vi.mocked(streamResponse).mockResolvedValue(
      new Response('data: {"text":"Hello"}\n\ndata: {"done":true}\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      })
    )

    const res = await chatPOST(
      new Request('http://localhost/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'How is this patient doing?' }],
          patientId: 'pat-001',
        }),
      })
    )
    expect(res.status).toBe(200)

    const providerText = [
      allPromptText(vi.mocked(complete)),
      allPromptText(vi.mocked(streamResponse)),
    ].join('\n')
    for (const marker of PHI_MARKERS) {
      expect(providerText).not.toContain(marker)
    }
    expect(prisma.patient.findUnique).not.toHaveBeenCalled()
  })
})
