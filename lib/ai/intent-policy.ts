/**
 * Server-side policy for AI command/chat intents.
 *
 * The LLM prompt asks the model to flag financial actions with
 * `requiresApproval`, but model output is untrusted input: a prompt injection
 * or hallucination can omit the flag. The server therefore owns the
 * classification of mutating intents and always requires explicit approval
 * before they execute.
 */

/** Intents that read data only and may execute immediately. */
export const READ_ONLY_INTENTS = [
  'search_patients',
  'check_patient',
  'show_appointments',
  'show_treatments',
  'show_invoices',
  'check_overdue',
  'show_revenue',
  'check_stock',
  'low_stock',
  'show_lab_orders',
  'show_prescriptions',
  'search_medications',
  'show_staff',
  'daily_summary',
] as const

/** Intents that create, update or cancel data and require human approval. */
export const MUTATING_INTENTS = [
  'create_patient',
  'update_patient',
  'book_appointment',
  'cancel_appointment',
  'reschedule_appointment',
  'complete_appointment',
  'create_treatment',
  'complete_treatment',
  'create_invoice',
  'generate_invoice',
  'record_payment',
  'add_inventory_item',
  'update_stock',
  'create_lab_order',
  'update_lab_order',
  'create_prescription',
  'add_medication',
] as const

const readOnly = new Set<string>(READ_ONLY_INTENTS)
const mutating = new Set<string>(MUTATING_INTENTS)

export function isKnownIntent(intent: string): boolean {
  return readOnly.has(intent) || mutating.has(intent)
}

export function isReadOnlyIntent(intent: string): boolean {
  return readOnly.has(intent)
}

export function isMutatingIntent(intent: string): boolean {
  return mutating.has(intent)
}

/**
 * Whether an intent must pause for explicit approval. Mutating intents are
 * always gated regardless of the model's `requiresApproval` value; a model
 * flag on a known read-only intent is honoured as an extra safety measure.
 */
export function requiresApproval(intent: string, modelFlag?: boolean): boolean {
  if (mutating.has(intent)) return true
  return modelFlag === true && readOnly.has(intent)
}

/**
 * Coerce LLM-supplied params into string values (the executor interface)
 * while dropping objects/functions that should never be persisted or signed.
 */
export function normalizeIntentParams(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === null || value === undefined) continue
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = String(value)
    } else if (
      Array.isArray(value) &&
      value.every((v) => typeof v === 'string' || typeof v === 'number')
    ) {
      out[key] = value.join(',')
    }
  }
  return out
}
