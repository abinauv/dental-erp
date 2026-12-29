// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'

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
vi.mock('@/lib/ai/context-builder', () => ({
  buildContext: vi.fn().mockResolvedValue({
    hospital: { id: 'h1', name: 'Test Clinic', plan: 'PROFESSIONAL' },
    user: { id: 'u1', name: 'Test User', role: 'ADMIN' },
  }),
  serializeContext: vi.fn().mockReturnValue('Hospital: Test Clinic'),
}))

import { POST as commandPOST } from '@/app/api/ai/command/route'
import { POST as chatPOST } from '@/app/api/ai/chat/route'
import { createApprovalToken } from '@/lib/ai/approval'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { complete, streamResponse } from '@/lib/ai/openrouter'
import { prisma } from '@/lib/prisma'
import { resetPrismaMocks } from '../__mocks__/prisma'

function mockAuth(overrides: Record<string, unknown> = {}) {
  vi.mocked(requireAuthAndRole).mockResolvedValue({
    error: null,
    user: { id: 'u1', name: 'Test User', role: 'ADMIN' },
    hospitalId: 'h1',
    ...overrides,
  } as any)
}

function commandReq(body: unknown) {
  return new Request('http://localhost/api/ai/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function chatReq(body: unknown) {
  return new Request('http://localhost/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function createPendingInvoice(requiresApprovalFlag = false) {
  vi.mocked(complete).mockResolvedValue({
    content: JSON.stringify({
      intent: 'create_invoice',
      params: { patientName: 'Alice' },
      confidence: 0.95,
      summary: 'Create invoice for Alice',
      requiresApproval: requiresApprovalFlag,
    }),
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    model: 'test',
  } as any)

  const res = await commandPOST(commandReq({ command: 'create invoice for Alice' }))
  const data = await res.json()
  const createCall = vi.mocked(prisma.aISkillExecution.create).mock.calls[0][0] as any
  return { res, data, nonce: createCall.data.id }
}

function setupInvoiceExecutionMocks() {
  vi.mocked(prisma.patient.findFirst).mockResolvedValue({
    id: 'p1',
    firstName: 'Alice',
    lastName: 'Smith',
    state: 'MH',
  } as any)
  vi.mocked(prisma.treatment.findMany).mockResolvedValue([
    { id: 't1', cost: 100, procedure: { name: 'Filling' } },
  ] as any)
  vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
    name: 'Test Clinic',
    plan: 'PROFESSIONAL',
    country: 'IN',
    state: 'MH',
  } as any)
  vi.mocked(prisma.invoice.count).mockResolvedValue(0)
  vi.mocked(prisma.invoice.create).mockResolvedValue({
    invoiceNo: 'INV-00001',
    totalAmount: 118,
    balanceAmount: 118,
  } as any)
}

function setupApprovalRecord(nonce: string, overrides: Record<string, unknown> = {}) {
  vi.mocked(prisma.aISkillExecution.findUnique).mockResolvedValue({
    id: nonce,
    hospitalId: 'h1',
    userId: 'u1',
    skill: 'create_invoice',
    status: 'PENDING',
    ...overrides,
  } as any)
  vi.mocked(prisma.aISkillExecution.updateMany).mockResolvedValue({ count: 1 } as any)
  vi.mocked(prisma.aISkillExecution.update).mockResolvedValue({} as any)
}

beforeEach(() => {
  resetPrismaMocks()
  vi.clearAllMocks()
  mockAuth()
  vi.mocked(prisma.aISkillExecution.create).mockResolvedValue({ id: 'exec-1' } as any)
  vi.mocked(prisma.aIConversation.create).mockResolvedValue({ id: 'conv-1' } as any)
  vi.mocked(prisma.auditLog.create).mockResolvedValue({ id: 'audit-1' } as any)
  vi.mocked(prisma.aISkillExecution.update).mockResolvedValue({} as any)
})

describe('AI command approval gate', () => {
  it('pauses a financial intent even when the model omits requiresApproval', async () => {
    const { res, data } = await createPendingInvoice(false)

    expect(res.status).toBe(200)
    expect(data.requiresApproval).toBe(true)
    expect(data.pendingApproval).toBe(true)
    expect(typeof data.approvalToken).toBe('string')
    expect(data.result.pendingApproval).toBe(true)
    // No invoice was created and no patient lookup happened before approval.
    expect(prisma.invoice.create).not.toHaveBeenCalled()
    expect(prisma.patient.findFirst).not.toHaveBeenCalled()
    // A pending execution row was recorded.
    expect(prisma.aISkillExecution.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hospitalId: 'h1',
          userId: 'u1',
          skill: 'create_invoice',
          status: 'PENDING',
        }),
      })
    )
  })

  it('executes the action only after an explicit approval POST and finalizes the row', async () => {
    const { data, nonce } = await createPendingInvoice(false)
    setupApprovalRecord(nonce)
    setupInvoiceExecutionMocks()

    const res = await commandPOST(commandReq({ approvalToken: data.approvalToken }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.approved).toBe(true)
    expect(body.requiresApproval).toBe(false)
    expect(body.intent).toBe('create_invoice')
    expect(body.result.success).toBe(true)
    expect(body.result.invoiceNo).toBe('INV-00001')
    expect(prisma.invoice.create).toHaveBeenCalledTimes(1)
    expect(prisma.aISkillExecution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: nonce, status: 'PENDING' }),
        data: { status: 'RUNNING' },
      })
    )
    expect(prisma.aISkillExecution.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: nonce },
        data: expect.objectContaining({ status: 'COMPLETED' }),
      })
    )
  })

  it('allows read-only intents to execute immediately', async () => {
    vi.mocked(complete).mockResolvedValue({
      content: JSON.stringify({
        intent: 'show_invoices',
        params: {},
        confidence: 0.95,
        summary: 'List invoices',
        requiresApproval: false,
      }),
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
      model: 'test',
    } as any)
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([] as any)

    const res = await commandPOST(commandReq({ command: 'show invoices' }))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.requiresApproval).toBe(false)
    expect(data.result.success).toBe(true)
    expect(data.approvalToken).toBeUndefined()
    expect(prisma.invoice.findMany).toHaveBeenCalled()
  })

  it('rejects tampered, expired and cross-user approval tokens', async () => {
    const expired = createApprovalToken(
      {
        nonce: 'n1',
        userId: 'u1',
        hospitalId: 'h1',
        intent: 'create_invoice',
        params: { patientName: 'Alice' },
      },
      -1000
    )

    for (const token of [
      'not-a-token',
      'tampered.signature',
      expired.token,
      createApprovalToken({
        nonce: 'n2',
        userId: 'u2',
        hospitalId: 'h1',
        intent: 'create_invoice',
        params: { patientName: 'Alice' },
      }).token,
      createApprovalToken({
        nonce: 'n3',
        userId: 'u1',
        hospitalId: 'h2',
        intent: 'create_invoice',
        params: { patientName: 'Alice' },
      }).token,
    ]) {
      const res = await commandPOST(commandReq({ approvalToken: token }))
      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toContain('Invalid or expired approval token')
    }
    expect(prisma.invoice.create).not.toHaveBeenCalled()
    expect(prisma.aISkillExecution.findUnique).not.toHaveBeenCalled()
  })

  it('rejects a replayed approval token once the pending row is claimed', async () => {
    const { data, nonce } = await createPendingInvoice(false)
    setupApprovalRecord(nonce)
    setupInvoiceExecutionMocks()
    vi.mocked(prisma.aISkillExecution.updateMany).mockResolvedValue({ count: 0 } as any)

    const res = await commandPOST(commandReq({ approvalToken: data.approvalToken }))
    expect(res.status).toBe(400)
    expect(prisma.invoice.create).not.toHaveBeenCalled()
  })

  it('rejects approval when the persisted intent does not match the token', async () => {
    const { data, nonce } = await createPendingInvoice(false)
    setupApprovalRecord(nonce, { skill: 'create_patient' })
    setupInvoiceExecutionMocks()

    const res = await commandPOST(commandReq({ approvalToken: data.approvalToken }))
    expect(res.status).toBe(400)
    expect(prisma.invoice.create).not.toHaveBeenCalled()
  })
})

describe('AI chat approval gate', () => {
  it('does not auto-execute mutating chat actions and returns an approval token', async () => {
    vi.mocked(complete).mockResolvedValue({
      content: JSON.stringify({
        action: 'create_invoice',
        params: { patientName: 'Alice' },
        summary: 'Create invoice for Alice',
        complexity: 'simple',
      }),
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
      model: 'test',
    } as any)

    const res = await chatPOST(
      chatReq({
        messages: [{ role: 'user', content: 'Create an invoice for Alice' }],
        stream: false,
      })
    )
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.requiresApproval).toBe(true)
    expect(data.pendingApproval).toBe(true)
    expect(typeof data.approvalToken).toBe('string')
    expect(data.response).toContain('Approval required')
    expect(prisma.invoice.create).not.toHaveBeenCalled()
    expect(prisma.patient.findFirst).not.toHaveBeenCalled()
    expect(vi.mocked(streamResponse)).not.toHaveBeenCalled()
  })

  it('returns an SSE approval event when streaming is enabled', async () => {
    vi.mocked(complete).mockResolvedValue({
      content: JSON.stringify({
        action: 'create_patient',
        params: { firstName: 'Alice', lastName: 'Smith', phone: '123' },
        complexity: 'simple',
      }),
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
      model: 'test',
    } as any)

    const res = await chatPOST(
      chatReq({
        messages: [{ role: 'user', content: 'Create patient Alice Smith 123' }],
      })
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toContain('text/event-stream')
    const text = await res.text()
    expect(text).toContain('"approvalRequired":true')
    expect(prisma.patient.create).not.toHaveBeenCalled()
    expect(vi.mocked(streamResponse)).not.toHaveBeenCalled()
  })
})
