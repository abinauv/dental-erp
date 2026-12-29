import { describe, it, expect, beforeAll } from 'vitest'
import { createRequire } from 'module'
import { buildContentSecurityPolicy } from '@/lib/content-security-policy'

const require = createRequire(import.meta.url)
const nextConfig = require('../../next.config.js')

type Header = { key: string; value: string }
type HeaderBlock = { source: string; headers: Header[] }

describe('Security headers (next.config.js)', () => {
  let blocks: HeaderBlock[]
  let globalHeaders: Header[]

  beforeAll(async () => {
    blocks = await nextConfig.headers()
    const global = blocks.find((b) => b.source === '/(.*)')
    globalHeaders = global?.headers || []
  })

  function header(key: string): string | undefined {
    return globalHeaders.find((h) => h.key === key)?.value
  }

  it('defines a global header block that covers both pages and API routes', () => {
    const global = blocks.find((b) => b.source === '/(.*)')
    expect(global).toBeDefined()
    // Next.js source pattern /(.*) matches every path, including / and /api/*.
    expect(global!.source).toBe('/(.*)')
  })

  it('sets a Content-Security-Policy with baseline directives', () => {
    const csp = header('Content-Security-Policy')
    expect(csp).toBeDefined()
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("script-src 'self'")
    expect(csp).toContain("style-src 'self'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
    expect(csp).toContain("form-action 'self'")
    expect(csp).toContain("frame-ancestors 'self'")
    expect(csp).toContain('https://checkout.razorpay.com')
    expect(csp).toContain('https://*.razorpay.com')
    expect(csp).toContain('https://*.daily.co')
  })

  it('sets HSTS for at least one year with includeSubDomains', () => {
    const hsts = header('Strict-Transport-Security')
    expect(hsts).toBeDefined()
    const maxAge = Number(hsts!.match(/max-age=(\d+)/)?.[1] || 0)
    expect(maxAge).toBeGreaterThanOrEqual(31536000)
    expect(hsts).toContain('includeSubDomains')
  })

  it('sets cross-origin isolation headers and baseline hardening headers', () => {
    expect(header('Cross-Origin-Opener-Policy')).toBe('same-origin')
    expect(header('Cross-Origin-Resource-Policy')).toBe('same-origin')
    expect(header('X-Content-Type-Options')).toBe('nosniff')
    expect(header('X-Frame-Options')).toBe('SAMEORIGIN')
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
    expect(header('Permissions-Policy')).toContain('camera=(self)')
  })

  it('builds a nonce-based script policy without unsafe-inline for documents', () => {
    const csp = buildContentSecurityPolicy({ nonce: 'test-nonce' })
    const scriptSrc = csp
      .split(';')
      .map((d) => d.trim())
      .find((d) => d.startsWith('script-src '))
    expect(scriptSrc).toContain("'nonce-test-nonce'")
    expect(scriptSrc).toContain("'strict-dynamic'")
    expect(scriptSrc).not.toContain("'unsafe-inline'")
  })

  it('adapts the frame policy to a configured Jitsi domain', () => {
    const previous = process.env.JITSI_DOMAIN
    process.env.JITSI_DOMAIN = 'video.example.org'
    try {
      const csp = buildContentSecurityPolicy()
      expect(csp).toContain('https://video.example.org')
    } finally {
      if (previous === undefined) delete process.env.JITSI_DOMAIN
      else process.env.JITSI_DOMAIN = previous
    }
  })
})
