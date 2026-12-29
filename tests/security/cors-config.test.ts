import { describe, it, expect, beforeAll } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const nextConfig = require('../../next.config.js')

async function getHeaderBlocks(): Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> {
  return nextConfig.headers()
}

describe('CORS configuration (next.config.js)', () => {
  let blocks: Array<{ source: string; headers: Array<{ key: string; value: string }> }>

  beforeAll(async () => {
    blocks = await getHeaderBlocks()
  })

  it('configures CORS only for API routes', () => {
    const corsBlocks = blocks.filter((b) => b.headers.some((h) => h.key.startsWith('Access-Control-')))
    expect(corsBlocks).toHaveLength(1)
    expect(corsBlocks[0].source).toBe('/api/:path*')
  })

  it('never combines wildcard origin with credentials', () => {
    for (const block of blocks) {
      const origin = block.headers.find((h) => h.key === 'Access-Control-Allow-Origin')?.value
      const credentials = block.headers.find(
        (h) => h.key === 'Access-Control-Allow-Credentials'
      )?.value
      if (origin === '*') {
        expect(credentials?.toLowerCase()).not.toBe('true')
      }
      expect(credentials?.toLowerCase()).not.toBe('true')
    }
  })

  it('does not advertise Cookie as an allowed cross-origin request header', () => {
    const api = blocks.find((b) => b.source === '/api/:path*')!
    const allowedHeaders =
      api.headers.find((h) => h.key === 'Access-Control-Allow-Headers')?.value || ''
    expect(allowedHeaders).not.toContain('Cookie')
    expect(allowedHeaders).toContain('Authorization')
  })

  it('allows the preflight methods used by the mobile client', () => {
    const api = blocks.find((b) => b.source === '/api/:path*')!
    const methods = api.headers.find((h) => h.key === 'Access-Control-Allow-Methods')?.value
    expect(methods).toContain('OPTIONS')
    expect(methods).toContain('GET')
    expect(methods).toContain('POST')
    expect(methods).toContain('PUT')
    expect(methods).toContain('PATCH')
    expect(methods).toContain('DELETE')
  })
})
