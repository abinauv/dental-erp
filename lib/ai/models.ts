/**
 * AI Model configuration for OpenRouter.
 * Maps task types to the optimal model + parameters.
 *
 * Cost tiers (approximate per 1M tokens):
 *   Flash-Lite (gemini-2.5-flash-lite) — $0.10 input / $0.40 output  (cheapest)
 *   Pro        (gemini-2.5-pro)        — $1.25 input / $10   output
 *   Opus       (claude-opus-4.5)       — $15   input / $75   output  (most capable)
 *
 * Strategy: use Flash for structured-output tasks (intent detection, JSON
 * generation, simple chat) and only escalate to Pro/Opus for tasks that
 * require deep reasoning, clinical accuracy, or long-form analysis.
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

/** The OpenRouter model for each size. */
export const SIZE_MODELS: Record<ModelSize, string> = {
  small: 'google/gemini-2.5-flash-lite',
  standard: 'google/gemini-2.5-pro',
  large: 'anthropic/claude-opus-4.5',
}

export const AI_MODELS: Record<string, ModelConfig> = {
  // ── Lightweight / Flash tier ───────────────────────────────────────────
  /** Intent detection, command parsing — structured JSON output */
  fast: {
    model: SIZE_MODELS.small,
    maxTokens: 2048,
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

  // ── Standard / Pro tier ────────────────────────────────────────────────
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
    maxTokens: 2048,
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

  // ── Premium / Opus tier ────────────────────────────────────────────────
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
    maxTokens: 2048,
    temperature: 0.1,
    size: 'small',
    task: 'command',
  },
}

/** Skill name → model tier */
/**
 * Skill → model tier mapping.
 *
 * Cost-optimization strategy (Feb 2026):
 *   - Flash Lite (chat)  → simple conversational skills that collect/relay info
 *   - Pro (default/billing/insights/scheduling/reports) → analysis & reasoning
 *   - Opus (clinical)    → safety-critical tasks (treatment, consent)
 *
 * Only escalate when the skill genuinely needs deeper reasoning.
 */
export const SKILL_MODEL_MAP: Record<string, string> = {
  // ── Flash Lite tier — conversational / relay skills ──────────────────
  'patient-intake': 'chat', // collects info, no analysis
  'lab-coordinator': 'chat', // routes orders, no reasoning
  'whatsapp-receptionist': 'chat', // FAQ + appointment relay
  'smart-scheduler': 'chat', // slot lookup, simple conflict check

  // ── Pro tier — requires analysis / reasoning ─────────────────────────
  'billing-agent': 'billing', // GST calc, multi-step invoicing
  'inventory-manager': 'insights', // demand prediction, anomaly detection
  'clinic-analyst': 'reports', // trend analysis, executive summaries
  'no-show-predictor': 'insights', // pattern analysis, risk scoring
  'inventory-forecaster': 'insights', // 30/60/90-day demand forecast
  'cashflow-forecaster': 'billing', // cash flow projection
  'patient-segmentation': 'insights', // RFM analysis, churn prediction
  'claim-analyzer': 'billing', // denial analysis, appeal drafting
  'dynamic-pricing': 'billing', // demand/utilization analysis

  // ── Opus tier — safety-critical ──────────────────────────────────────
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
