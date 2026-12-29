/**
 * Privacy helpers for AI context sent to external model providers.
 *
 * Default posture: PHI is withheld. Sending patient medical/identifying data
 * to an external provider requires BOTH:
 *   1. deployment-level acknowledgement (`AI_PHI_CONSENT=true`, e.g. after a
 *      DPA is in place), and
 *   2. an explicit per-request opt-in (`phiConsent: true`).
 */

/** True only with deployment acknowledgement AND explicit per-request consent. */
export function isPhiConsentGranted(requested?: unknown): boolean {
  return requested === true && process.env.AI_PHI_CONSENT === 'true'
}

const SENSITIVE_KEY_RE =
  /medical|allerg|medicat|diagnos|hiv|hepatitis|pregnan|diabetes|hypertension|heart|epilep|bleeding|bloodGroup|riskScore|outstandingBalance|currentMedications/i

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key)
}

/**
 * Deep-clone a value for inclusion in a provider prompt, replacing
 * PHI-bearing fields with a redaction marker. Used for action results that
 * are echoed back into the chat prompt.
 */
export function sanitizeForAI<T>(value: T): T {
  const seen = new WeakSet<object>()

  function walk(node: unknown): unknown {
    if (node === null || node === undefined) return node
    if (Array.isArray(node)) return node.map((item) => walk(item))
    if (typeof node !== 'object') return node
    if (node instanceof Date) return node.toISOString()
    if (seen.has(node as object)) return '[Circular]'
    seen.add(node as object)

    const out: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      if (isSensitiveKey(key)) {
        if (Array.isArray(val) && val.length === 0) out[key] = []
        else out[key] = '[REDACTED]'
      } else {
        out[key] = walk(val)
      }
    }
    return out
  }

  return walk(value) as T
}
