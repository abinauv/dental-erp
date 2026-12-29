/**
 * Build the Content-Security-Policy shared by next.config.js (baseline for all
 * responses) and proxy.ts (per-request nonce policy for page documents).
 *
 * - Without a nonce, `'unsafe-inline'` is needed for Next.js hydration scripts.
 * - With a nonce, the script policy switches to `'nonce-...' 'strict-dynamic'`
 *   and drops `'unsafe-inline'`; the baseline policy still allows the same
 *   first-party/Razorpay sources so the intersection of both stays usable.
 *
 * Cross-Origin-Embedder-Policy is intentionally left at its default
 * (`unsafe-none`): require-corp/credentialless blocks the Razorpay Checkout
 * iframe, which has not been verified to send CORP headers.
 *
 * @param {{ nonce?: string }} [options]
 * @returns {string}
 */
function buildContentSecurityPolicy(options = {}) {
  const { nonce } = options
  const jitsiDomain = process.env.JITSI_DOMAIN || 'meet.jit.si'
  const isDev = process.env.NODE_ENV !== 'production'

  const scriptSrc = nonce
    ? ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", 'https://checkout.razorpay.com']
    : ["'self'", "'unsafe-inline'", 'https://checkout.razorpay.com']
  if (isDev) scriptSrc.push("'unsafe-eval'")

  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://*.razorpay.com",
    `frame-src 'self' https://*.razorpay.com https://*.daily.co https://${jitsiDomain}`,
    `media-src 'self' blob: https://*.daily.co https://${jitsiDomain}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ].join('; ')
}

module.exports = { buildContentSecurityPolicy }
