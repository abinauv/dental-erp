import { afterEach, describe, expect, it, vi } from 'vitest'
import bcryptjs from 'bcryptjs'
import { hashPassword, verifyPassword } from '@/lib/password-hash'

// Passwords people have, and those at the edges of what bcrypt reads (72 bytes).
const PASSWORDS = {
  plain: 'Passw0rd!',
  hindi: 'पासवर्ड१२३',
  german: 'Größe-Straße-9',
  emoji: '🦷🔑 smile',
  'zero byte': 'abc\0def',
  '72 bytes': 'a'.repeat(72),
  'longer than bcrypt reads': 'xY9!'.repeat(32),
}

describe('password hashes', () => {
  // Every password stored before @node-rs/bcrypt was hashed by bcryptjs.
  it.each(Object.entries(PASSWORDS))('accepts hashes made by bcryptjs: %s', async (_, password) => {
    const stored = await bcryptjs.hash(password, 4)
    expect(await verifyPassword(password, stored)).toBe(true)
    expect(await verifyPassword(`x${password}`, stored)).toBe(false)
  })

  it.each(Object.entries(PASSWORDS))('makes hashes bcryptjs accepts: %s', async (_, password) => {
    expect(await bcryptjs.compare(password, await hashPassword(password))).toBe(true)
  })

  it.each(['$2a$', '$2y$'])('accepts the older %s prefix', async (prefix) => {
    const stored = (await bcryptjs.hash('Passw0rd!', 4)).replace('$2b$', () => prefix)
    expect(stored.startsWith(prefix)).toBe(true)
    expect(await verifyPassword('Passw0rd!', stored)).toBe(true)
  })

  it('keeps the cost at 10 and salts every hash', async () => {
    const [first, second] = await Promise.all([hashPassword('same'), hashPassword('same')])
    expect(first).toMatch(/^\$2b\$10\$.{53}$/)
    expect(second).not.toBe(first)
  })

  it.each(['', 'not-a-hash', `$2b$10$${'x'.repeat(53)}`])('refuses %j as a hash', async (hash) => {
    expect(await verifyPassword('Passw0rd!', hash)).toBe(false)
  })
})

describe('without a binary for the platform', () => {
  afterEach(() => {
    vi.doUnmock('@node-rs/bcrypt')
    vi.resetModules()
  })

  it('falls back to bcryptjs, so people can still sign in', async () => {
    vi.resetModules()
    vi.doMock('@node-rs/bcrypt', () => {
      throw new Error('Cannot find native binding')
    })
    const fallback = await import('@/lib/password-hash')
    const hash = await fallback.hashPassword('Passw0rd!')
    expect(hash).toMatch(/^\$2b\$10\$/)
    expect(await fallback.verifyPassword('Passw0rd!', hash)).toBe(true)
    // And the two agree on each other's.
    expect(await verifyPassword('Passw0rd!', hash)).toBe(true)
  })
})
