/**
 * The clinic's AI settings (Settings → AI), and the checks that make them count.
 *
 * They are rows in the Setting table, saved as text. lib/ai/provider applies
 * them to every AI call made for a clinic, so a new AI feature obeys the master
 * switch without doing anything; the chat and the command bar also have a
 * switch of their own, checked in their routes.
 */
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { translateError } from '@/lib/i18n/api-messages'

export type ModelPreference = 'economy' | 'balanced' | 'quality'

export interface AISettings {
  enabled: boolean
  chatEnabled: boolean
  commandBarEnabled: boolean
  morningBriefing: boolean
  modelPreference: ModelPreference
  /** In the clinic's currency. The assistant leaves larger amounts to people. */
  financialApprovalLimit: number
  /** In the clinic's currency, per calendar month. */
  monthlyBudget: number
}

/** What applies until a clinic saves its own: the values the page starts with. */
export const AI_SETTING_DEFAULTS: AISettings = {
  enabled: true,
  chatEnabled: true,
  commandBarEnabled: true,
  morningBriefing: true,
  modelPreference: 'balanced',
  financialApprovalLimit: 5000,
  monthlyBudget: 10000,
}

const PREFERENCES: readonly string[] = ['economy', 'balanced', 'quality']

const flag = (value: string | undefined, fallback: boolean) =>
  value === undefined ? fallback : value === 'true'

function amount(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

export function parseAISettings(rows: { key: string; value: string }[]): AISettings {
  const saved = new Map(rows.map((row) => [row.key, row.value]))
  const d = AI_SETTING_DEFAULTS
  const preference = saved.get('ai_model_preference') ?? ''
  return {
    enabled: flag(saved.get('ai_enabled'), d.enabled),
    chatEnabled: flag(saved.get('ai_chat_enabled'), d.chatEnabled),
    commandBarEnabled: flag(saved.get('ai_command_bar_enabled'), d.commandBarEnabled),
    morningBriefing: flag(saved.get('ai_morning_briefing'), d.morningBriefing),
    modelPreference: PREFERENCES.includes(preference)
      ? (preference as ModelPreference)
      : d.modelPreference,
    financialApprovalLimit: amount(
      saved.get('ai_financial_approval_limit'),
      d.financialApprovalLimit
    ),
    monthlyBudget: amount(saved.get('ai_monthly_budget'), d.monthlyBudget),
  }
}

export async function getAISettings(hospitalId: string): Promise<AISettings> {
  const rows = await prisma.setting.findMany({
    where: {
      hospitalId,
      key: {
        in: [
          'ai_enabled',
          'ai_chat_enabled',
          'ai_command_bar_enabled',
          'ai_morning_briefing',
          'ai_model_preference',
          'ai_financial_approval_limit',
          'ai_monthly_budget',
        ],
      },
    },
    select: { key: true, value: true },
  })
  return parseAISettings(rows)
}

export const AI_DISABLED = 'AI_DISABLED'

/** An AI call the clinic's settings don't allow. The message is for people. */
export class AIUnavailableError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number
  ) {
    super(message)
    this.name = 'AIUnavailableError'
  }
}

/** Throws unless the clinic has AI switched on. */
export function assertAIEnabled(settings: AISettings): void {
  if (!settings.enabled) {
    throw new AIUnavailableError(
      'AI features are turned off for this clinic. An admin can turn them on under Settings → AI.',
      AI_DISABLED,
      403
    )
  }
}

/** Throws unless the clinic has this part of the assistant switched on. */
export function assertAssistantEnabled(settings: AISettings, part: 'chat' | 'commandBar'): void {
  assertAIEnabled(settings)
  if (part === 'chat' ? settings.chatEnabled : settings.commandBarEnabled) return
  throw new AIUnavailableError(
    part === 'chat'
      ? 'The AI chat is turned off for this clinic. An admin can turn it on under Settings → AI.'
      : 'The command bar is turned off for this clinic. An admin can turn it on under Settings → AI.',
    AI_DISABLED,
    403
  )
}

/** The API answer to an AIUnavailableError, in the requester's language. */
export async function aiUnavailableResponse(error: AIUnavailableError): Promise<NextResponse> {
  return NextResponse.json(
    { error: await translateError(error.message), code: error.code },
    { status: error.status }
  )
}
