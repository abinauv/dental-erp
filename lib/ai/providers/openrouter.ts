/**
 * OpenRouter provider (default). OpenAI-compatible chat completions over HTTP;
 * model strings are OpenRouter identifiers (e.g. `anthropic/claude-sonnet-5.5`).
 */

import type {
  AIProvider,
  ChatMessage,
  CompletionResponse,
  CompletionUsage,
  OnUsage,
} from '../provider'
import { SIZE_MODELS, THINKING_TOKENS, type ModelConfig } from '../models'

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1'

function getHeaders(): Record<string, string> {
  const key = process.env.OPENROUTER_API_KEY
  if (!key) throw new Error('OPENROUTER_API_KEY is not set. Add it to your .env file.')
  return {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': process.env.NEXTAUTH_URL || 'http://localhost:3000',
    'X-Title': 'DentalERP AI',
  }
}

function readUsage(usage: any): CompletionUsage {
  return {
    promptTokens: usage?.prompt_tokens || 0,
    completionTokens: usage?.completion_tokens || 0,
    totalTokens: usage?.total_tokens || 0,
    // OpenRouter says what the call cost, in US dollars.
    ...(typeof usage?.cost === 'number' ? { costUsd: usage.cost } : {}),
  }
}

/**
 * The model and how it should answer. Current Claude models refuse a
 * `temperature` (HTTP 400); how long they think is set by `reasoning` instead:
 * https://openrouter.ai/docs/use-cases/reasoning-tokens
 */
function modelParams(config: Partial<ModelConfig>) {
  const model = config.model || SIZE_MODELS.standard
  const maxTokens = config.maxTokens || 4096
  return model.startsWith('anthropic/')
    ? {
        model,
        max_tokens: maxTokens + THINKING_TOKENS,
        reasoning: { effort: config.size === 'small' ? 'low' : 'medium' },
      }
    : { model, max_tokens: maxTokens, temperature: config.temperature ?? 0.7 }
}

async function complete(
  messages: ChatMessage[],
  config: Partial<ModelConfig> = {}
): Promise<CompletionResponse> {
  const res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({
      ...modelParams(config),
      messages,
    }),
  })

  if (!res.ok) {
    throw new Error(`OpenRouter [${res.status}]: ${await res.text()}`)
  }

  const data = await res.json()
  return {
    content: data.choices?.[0]?.message?.content || '',
    usage: readUsage(data.usage),
    model: data.model || config.model || 'unknown',
  }
}

async function streamResponse(
  messages: ChatMessage[],
  config: Partial<ModelConfig> = {},
  onUsage?: OnUsage
): Promise<Response> {
  const res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({
      ...modelParams(config),
      messages,
      stream: true,
    }),
  })

  if (!res.ok) {
    throw new Error(`OpenRouter stream [${res.status}]: ${await res.text()}`)
  }

  const body = res.body
  if (!body) throw new Error('Empty response body from OpenRouter')

  const decoder = new TextDecoder()
  const encoder = new TextEncoder()

  const output = body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        const text = decoder.decode(chunk, { stream: true })
        for (const line of text.split('\n')) {
          const trimmed = line.trim()
          if (!trimmed.startsWith('data: ')) continue
          const payload = trimmed.slice(6)
          if (payload === '[DONE]') {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`))
            return
          }
          try {
            const parsed = JSON.parse(payload)
            if (parsed.usage) {
              onUsage?.(readUsage(parsed.usage), parsed.model || config.model || 'unknown')
            }
            const content = parsed.choices?.[0]?.delta?.content
            if (content) {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text: content })}\n\n`))
            }
          } catch {
            // skip malformed SSE chunks
          }
        }
      },
    })
  )

  return new Response(output, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}

export const openRouterProvider: AIProvider = { complete, streamResponse }
