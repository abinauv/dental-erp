/**
 * AI provider abstraction.
 *
 * The AI layer is pluggable. `AI_PROVIDER` selects the backend at runtime:
 *   - `openrouter` (default) — OpenAI-compatible HTTP, the zero-config default;
 *     keeps working with just OPENROUTER_API_KEY.
 *   - `anthropic` — Claude via the official Anthropic SDK (ANTHROPIC_API_KEY).
 *   - `bedrock` — Claude via Amazon Bedrock (AWS credentials + region).
 *
 * Callers use `complete` / `streamResponse` / `extractJSON` and never touch a
 * provider directly. Providers are imported lazily so a deployment only loads
 * the SDK for the backend it actually uses.
 */

import { currentAuditActor } from '@/lib/audit-context'
import { applyModelPreference, type ModelConfig } from './models'
import { costInUsd } from './pricing'
import { assertAIEnabled, getAISettings } from './settings'
import { assertWithinBudget, recordUsage } from './usage'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface CompletionUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  /** In US dollars, when the provider says what the call cost. */
  costUsd?: number
}

export type OnUsage = (usage: CompletionUsage, model: string) => void

export interface CompletionResponse {
  content: string
  usage: CompletionUsage
  model: string
}

export interface AIProvider {
  complete(messages: ChatMessage[], config?: Partial<ModelConfig>): Promise<CompletionResponse>
  streamResponse(
    messages: ChatMessage[],
    config?: Partial<ModelConfig>,
    onUsage?: OnUsage
  ): Promise<Response>
}

export type ProviderName = 'openrouter' | 'anthropic' | 'bedrock'

/** The configured provider, defaulting to OpenRouter. */
export function getProviderName(): ProviderName {
  const p = (process.env.AI_PROVIDER || 'openrouter').toLowerCase()
  return p === 'anthropic' || p === 'bedrock' ? p : 'openrouter'
}

let cached: AIProvider | undefined
let cachedName: ProviderName | undefined

/** Resolve the active provider (lazily imported, then cached per name). */
export async function getAIProvider(): Promise<AIProvider> {
  const name = getProviderName()
  if (cached && cachedName === name) return cached

  switch (name) {
    case 'anthropic':
      cached = (await import('./providers/anthropic')).anthropicProvider
      break
    case 'bedrock':
      cached = (await import('./providers/bedrock')).bedrockProvider
      break
    default:
      cached = (await import('./providers/openrouter')).openRouterProvider
  }
  cachedName = name
  return cached
}

/**
 * Applies the clinic's AI settings to a call: refuses it when AI is switched
 * off or the month's budget is used up, picks the size of model the clinic
 * prefers, and records what the call used. The clinic is the one the request
 * was authenticated for (lib/audit-context); a job that works for clinics
 * without a request says which with runAsAuditActor.
 */
async function forClinic(
  actor: { hospitalId?: string; userId?: string } | undefined,
  config: Partial<ModelConfig>
): Promise<{
  config: Partial<ModelConfig>
  record: (...args: Parameters<OnUsage>) => Promise<void>
}> {
  const hospitalId = actor?.hospitalId
  if (!hospitalId) return { config, record: async () => {} }
  const settings = await getAISettings(hospitalId)
  assertAIEnabled(settings)
  await assertWithinBudget(hospitalId, settings)
  return {
    config: applyModelPreference(config, settings.modelPreference),
    record: (usage, model) =>
      recordUsage({
        hospitalId,
        userId: actor.userId,
        task: config.task ?? 'other',
        provider: getProviderName(),
        model,
        inputTokens: usage.promptTokens,
        outputTokens: usage.completionTokens,
        costUsd: usage.costUsd ?? costInUsd(model, usage),
      }),
  }
}

/**
 * Claude refuses a conversation that doesn't start with the user. Many features
 * send only instructions, and a long chat is cut to its last messages, which may
 * start with an answer.
 */
export function startWithUser(messages: ChatMessage[]): ChatMessage[] {
  const system = messages.filter((m) => m.role === 'system')
  const turns = messages.filter((m) => m.role !== 'system')
  const firstUser = turns.findIndex((m) => m.role === 'user')
  return firstUser === -1
    ? [...system, { role: 'user', content: 'Please do this now.' }]
    : [...system, ...turns.slice(firstUser)]
}

/** Non-streaming chat completion through the active provider. */
export async function complete(
  messages: ChatMessage[],
  config: Partial<ModelConfig> = {}
): Promise<CompletionResponse> {
  const call = await forClinic(currentAuditActor(), config)
  const response = await (await getAIProvider()).complete(startWithUser(messages), call.config)
  await call.record(response.usage, response.model)
  return response
}

/** Streaming SSE response (`data: {"text":...}` then `data: {"done":true}`). */
export async function streamResponse(
  messages: ChatMessage[],
  config: Partial<ModelConfig> = {}
): Promise<Response> {
  const call = await forClinic(currentAuditActor(), config)
  return (await getAIProvider()).streamResponse(
    startWithUser(messages),
    call.config,
    (usage, model) => void call.record(usage, model)
  )
}

/** Extract JSON from AI output that may be wrapped in markdown code fences. */
export function extractJSON(text: string): string {
  const match = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  return match ? match[1].trim() : text.trim()
}
