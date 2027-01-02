/**
 * Which AI model each kind of task uses.
 *
 * A task needs a size of model: small for structured output and simple chat,
 * standard for reasoning and analysis, large for the safety-critical clinical
 * work (contraindications, consent). SIZE_MODELS names the model for each size.
 */

export type ModelSize = 'small' | 'standard' | 'large'

export interface ModelConfig {
  model: string
  maxTokens: number
  temperature: number
  /** Which size of model the task needs; the clinic's preference can shift it. */
  size?: ModelSize
  /** What it was for, in the usage figures. */
  task?: string
}

/**
 * The OpenRouter model for each size. Ids, prices and tool support from
 * https://openrouter.ai/api/v1/models on 2027-01-01, in dollars per million
 * tokens in/out: 0.10/0.50, 2/10 and 4/20.
 *
 * They replace google/gemini-2.5-flash-lite and google/gemini-2.5-pro (Google
 * shut 2.5 Pro down on 2026-12-01 and OpenRouter no longer lists it, and
 * Google's terms don't allow its API in clinical practice:
 * https://aistudio.google.com/docs/terms) and anthropic/claude-opus-4.5, which
 * is retired on 2027-01-22
 * (https://platform.claude.com/docs/en/about-claude/model-deprecations).
 */
export const SIZE_MODELS: Record<ModelSize, string> = {
  small: 'anthropic/claude-haiku-5.5',
  standard: 'anthropic/claude-sonnet-5.5',
  large: 'anthropic/claude-opus-5.5',
}

/**
 * Room for thinking, on top of a task's maxTokens. Current Claude models think
 * before they answer, and that counts towards the limit: without extra room a
 * long answer is cut off, or never starts.
 * https://platform.claude.com/docs/en/build-with-claude/thinking
 */
export const THINKING_TOKENS = 8192

export const AI_MODELS: Record<string, ModelConfig> = {
  // ── Small ──────────────────────────────────────────────────────────────
  /** Intent detection, command parsing — structured JSON output */
  fast: {
    model: SIZE_MODELS.small,
    maxTokens: 4096,
    temperature: 0.1,
    size: 'small',
    task: 'fast',
  },
  /** Simple chat: greetings, FAQs, basic lookups, confirmations */
  chat: {
    model: SIZE_MODELS.small,
    maxTokens: 4096,
    temperature: 0.7,
    size: 'small',
    task: 'chat',
  },

  // ── Standard ───────────────────────────────────────────────────────────
  /** General-purpose: complex reasoning, multi-step conversations */
  default: {
    model: SIZE_MODELS.standard,
    maxTokens: 4096,
    temperature: 0.7,
    size: 'standard',
    task: 'default',
  },
  /** Long-form reports and analytics */
  reports: {
    model: SIZE_MODELS.standard,
    maxTokens: 8192,
    temperature: 0.3,
    size: 'standard',
    task: 'reports',
  },
  /** Natural language → Prisma query translation */
  query: {
    model: SIZE_MODELS.standard,
    maxTokens: 4096,
    temperature: 0.1,
    size: 'standard',
    task: 'query',
  },
  /** Appointment scheduling with conflict resolution */
  scheduling: {
    model: SIZE_MODELS.standard,
    maxTokens: 4096,
    temperature: 0.3,
    size: 'standard',
    task: 'scheduling',
  },
  /** Financial calculations, GST, billing */
  billing: {
    model: SIZE_MODELS.standard,
    maxTokens: 4096,
    temperature: 0.1,
    size: 'standard',
    task: 'billing',
  },
  /** Analytics, forecasting, segmentation */
  insights: {
    model: SIZE_MODELS.standard,
    maxTokens: 4096,
    temperature: 0.3,
    size: 'standard',
    task: 'insights',
  },

  // ── Large ──────────────────────────────────────────────────────────────
  /** Safety-critical: treatment planning, contraindication checks, consent */
  clinical: {
    model: SIZE_MODELS.large,
    maxTokens: 8192,
    temperature: 0.2,
    size: 'large',
    task: 'clinical',
  },

  // ── Legacy alias (kept for backward compat) ────────────────────────────
  command: {
    model: SIZE_MODELS.small,
    maxTokens: 4096,
    temperature: 0.1,
    size: 'small',
    task: 'command',
  },
}

/** The task each skill counts as. Only escalate when it needs the reasoning. */
export const SKILL_MODEL_MAP: Record<string, string> = {
  // Small: collects or relays information
  'patient-intake': 'chat', // collects info, no analysis
  'lab-coordinator': 'chat', // routes orders, no reasoning
  'whatsapp-receptionist': 'chat', // FAQ + appointment relay
  'smart-scheduler': 'chat', // slot lookup, simple conflict check

  // Standard: analysis and reasoning
  'billing-agent': 'billing', // GST calc, multi-step invoicing
  'inventory-manager': 'insights', // demand prediction, anomaly detection
  'clinic-analyst': 'reports', // trend analysis, executive summaries
  'no-show-predictor': 'insights', // pattern analysis, risk scoring
  'inventory-forecaster': 'insights', // 30/60/90-day demand forecast
  'cashflow-forecaster': 'billing', // cash flow projection
  'patient-segmentation': 'insights', // RFM analysis, churn prediction
  'claim-analyzer': 'billing', // denial analysis, appeal drafting
  'dynamic-pricing': 'billing', // demand/utilization analysis

  // Large: safety-critical
  'treatment-advisor': 'clinical', // contraindication checks
  'consent-generator': 'clinical', // legal/clinical document generation
}

export function getModelForSkill(skillName: string): ModelConfig {
  return AI_MODELS[SKILL_MODEL_MAP[skillName] || 'default']
}

export function getModelByTier(tier: string): ModelConfig {
  return AI_MODELS[tier] || AI_MODELS.default
}

/**
 * The same task on the size of model the clinic prefers (Settings → AI):
 * economy uses the small model for what normally takes the standard one, and
 * quality moves every task one size up. Economy leaves the large tasks alone:
 * they are the safety-critical ones (contraindications, consent).
 */
export function applyModelPreference<T extends Partial<ModelConfig>>(
  config: T,
  preference: 'economy' | 'balanced' | 'quality'
): T {
  if (!config.size || preference === 'balanced') return config
  const size: ModelSize =
    preference === 'economy'
      ? config.size === 'standard'
        ? 'small'
        : config.size
      : config.size === 'small'
        ? 'standard'
        : 'large'
  return size === config.size ? config : { ...config, size, model: SIZE_MODELS[size] }
}

/**
 * Map a logical (OpenRouter/Gemini) model string to a Claude model, for the
 * Claude-only providers (Anthropic, Bedrock). The tiers above are expressed in
 * OpenRouter identifiers, so the Claude providers translate them to the nearest
 * Claude capability tier. Returns a bare model id (e.g. `claude-sonnet-5-5`);
 * the Bedrock provider adds its `anthropic.` prefix.
 */
export function resolveClaudeModel(model?: string): string {
  const m = (model || '').toLowerCase()
  if (m.includes('opus')) return 'claude-opus-5-5' // safety-critical / premium tier
  if (m.includes('haiku') || m.includes('flash') || m.includes('lite')) return 'claude-haiku-5-5' // lightweight tier
  return 'claude-sonnet-5-5' // standard tier (default, incl. the Pro tier)
}
