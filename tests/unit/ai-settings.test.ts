import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runAsAuditActor } from '@/lib/audit-context'

const rows = vi.hoisted(() => ({ value: [] as { key: string; value: string }[] }))
const db = vi.hoisted(() => ({
  spentUsd: 0,
  hospital: { currency: 'INR', timezone: 'Asia/Kolkata' },
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    setting: { findMany: vi.fn(async () => rows.value) },
    hospital: { findUnique: vi.fn(async () => db.hospital) },
    aIUsage: {
      aggregate: vi.fn(async () => ({ _sum: { costUsd: db.spentUsd } })),
      create: vi.fn(async () => ({})),
    },
  },
}))

import { AI_SETTING_DEFAULTS, AIUnavailableError, parseAISettings } from '@/lib/ai/settings'
import { applyModelPreference, getModelByTier, SIZE_MODELS } from '@/lib/ai/models'
import { complete, streamResponse } from '@/lib/ai/provider'
import { costInUsd, usdRate } from '@/lib/ai/pricing'
import { monthStart } from '@/lib/ai/usage'
import { prisma } from '@/lib/prisma'

const save = (settings: Record<string, string>) => {
  rows.value = Object.entries(settings).map(([key, value]) => ({ key, value }))
}

describe('parseAISettings', () => {
  it('starts with the values the settings page shows', () => {
    expect(parseAISettings([])).toEqual(AI_SETTING_DEFAULTS)
  })

  it('reads what the page saves', () => {
    const settings = parseAISettings([
      { key: 'ai_enabled', value: 'true' },
      { key: 'ai_chat_enabled', value: 'false' },
      { key: 'ai_model_preference', value: 'economy' },
      { key: 'ai_financial_approval_limit', value: '0' },
      { key: 'ai_monthly_budget', value: '250.5' },
    ])
    expect(settings).toMatchObject({
      enabled: true,
      chatEnabled: false,
      commandBarEnabled: true,
      modelPreference: 'economy',
      financialApprovalLimit: 0,
      monthlyBudget: 250.5,
    })
  })

  it('falls back to the defaults for values that make no sense', () => {
    const settings = parseAISettings([
      { key: 'ai_model_preference', value: 'best' },
      { key: 'ai_financial_approval_limit', value: 'NaN' },
      { key: 'ai_monthly_budget', value: '-1' },
    ])
    expect(settings).toEqual(AI_SETTING_DEFAULTS)
  })
})

describe('applyModelPreference', () => {
  const sizes = (preference: 'economy' | 'balanced' | 'quality') =>
    ['chat', 'default', 'clinical'].map(
      (tier) => applyModelPreference(getModelByTier(tier), preference).size
    )

  it('moves tasks between model sizes, never below the large one for clinical work', () => {
    expect(sizes('economy')).toEqual(['small', 'small', 'large'])
    expect(sizes('balanced')).toEqual(['small', 'standard', 'large'])
    expect(sizes('quality')).toEqual(['standard', 'large', 'large'])
  })

  it('keeps the task’s own limits', () => {
    expect(applyModelPreference(getModelByTier('reports'), 'economy')).toEqual({
      ...getModelByTier('reports'),
      size: 'small',
      model: SIZE_MODELS.small,
    })
  })
})

describe('every AI call follows the clinic’s settings', () => {
  const inClinic = <T>(fn: () => T) => runAsAuditActor({ hospitalId: 'h1', userId: 'u1' }, fn)
  const sent = () => JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))

  beforeEach(() => {
    save({})
    db.spentUsd = 0
    db.hospital = { currency: 'INR', timezone: 'Asia/Kolkata' }
    vi.stubEnv('AI_PROVIDER', '')
    vi.stubEnv('OPENROUTER_API_KEY', 'test')
    vi.mocked(global.fetch).mockReset()
    vi.mocked(global.fetch).mockImplementation(
      async () => new Response('{"choices":[{"message":{"content":"ok"}}]}')
    )
  })

  it('makes no call when AI is switched off', async () => {
    save({ ai_enabled: 'false' })
    await expect(inClinic(() => complete([{ role: 'user', content: 'hi' }]))).rejects.toThrow(
      AIUnavailableError
    )
    await expect(inClinic(() => streamResponse([{ role: 'user', content: 'hi' }]))).rejects.toThrow(
      AIUnavailableError
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses the model size the clinic prefers', async () => {
    save({ ai_model_preference: 'quality' })
    await inClinic(() => complete([{ role: 'user', content: 'hi' }], getModelByTier('billing')))
    expect(sent().model).toBe(SIZE_MODELS.large)
  })

  it('records what a call used and cost', async () => {
    vi.mocked(global.fetch).mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            model: 'openai/gpt-6.2-sol',
            choices: [{ message: { content: 'ok' } }],
            usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 },
          })
        )
    )
    await inClinic(() => complete([{ role: 'user', content: 'hi' }], getModelByTier('billing')))
    expect(prisma.aIUsage.create).toHaveBeenCalledWith({
      data: {
        hospitalId: 'h1',
        userId: 'u1',
        task: 'billing',
        provider: 'openrouter',
        model: 'openai/gpt-6.2-sol',
        inputTokens: 1000,
        outputTokens: 100,
        costUsd: 0.003,
      },
    })
  })

  it('records what a streamed call used, at the cost the provider reports', async () => {
    const chunks = [
      '{"choices":[{"delta":{"content":"ok"}}]}',
      '{"model":"m","choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2,"cost":0.01}}',
      '[DONE]',
    ]
    vi.mocked(global.fetch).mockImplementation(
      async () => new Response(chunks.map((c) => `data: ${c}\n\n`).join(''))
    )
    const res = await inClinic(() => streamResponse([{ role: 'user', content: 'hi' }]))
    await res.text()
    expect(vi.mocked(prisma.aIUsage.create).mock.calls[0][0].data).toMatchObject({
      inputTokens: 5,
      outputTokens: 2,
      costUsd: 0.01,
    })
  })

  it('stops at the monthly budget, in the clinic’s currency', async () => {
    save({ ai_monthly_budget: '500' })
    db.spentUsd = 5 // about 468 rupees
    await inClinic(() => complete([{ role: 'user', content: 'hi' }]))
    db.spentUsd = 6 // about 561
    await expect(inClinic(() => complete([{ role: 'user', content: 'hi' }]))).rejects.toMatchObject(
      { code: 'AI_BUDGET_REACHED' }
    )
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('cannot hold a budget in a currency it has no rate for', async () => {
    save({ ai_monthly_budget: '1' })
    db.hospital = { currency: 'XTS', timezone: 'UTC' }
    db.spentUsd = 100
    await inClinic(() => complete([{ role: 'user', content: 'hi' }]))
    vi.stubEnv('AI_USD_RATE', '300')
    await expect(inClinic(() => complete([{ role: 'user', content: 'hi' }]))).rejects.toThrow()
  })
})

describe('what calls cost', () => {
  it('knows a model by any of its names', () => {
    const usage = { promptTokens: 1_000_000, completionTokens: 1_000_000 }
    for (const name of [
      'claude-opus-5-5',
      'anthropic/claude-opus-5.5',
      'anthropic.claude-opus-5-5',
      'us.anthropic.claude-opus-5-5',
    ]) {
      expect(costInUsd(name, usage)).toBe(24)
    }
    expect(costInUsd('some-local-model', usage)).toBeNull()
    vi.stubEnv('AI_PRICE_INPUT', '1')
    vi.stubEnv('AI_PRICE_OUTPUT', '2')
    expect(costInUsd('some-local-model', usage)).toBe(3)
    vi.unstubAllEnvs()
  })

  it('has a rate for the currencies of the supported locales', () => {
    for (const currency of ['INR', 'USD', 'EUR']) expect(usdRate(currency)).toBeGreaterThan(0)
  })

  it('counts the month on the clinic’s clock', () => {
    // 20:00 UTC on 31 January is already February in India.
    const at = new Date('2027-01-31T20:00:00Z')
    expect(monthStart('Asia/Kolkata', at).toISOString()).toBe('2027-01-31T18:30:00.000Z')
    expect(monthStart('UTC', at).toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })
})
