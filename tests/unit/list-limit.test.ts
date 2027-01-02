import { describe, expect, it } from 'vitest'
import { listLimit, MAX_LIST_LIMIT } from '@/lib/list-limit'

const limit = (query: string) => listLimit(new URLSearchParams(query), 20)

describe('listLimit', () => {
  it('uses what was asked for, up to the most a list returns', () => {
    expect(limit('limit=50')).toBe(50)
    expect(limit(`limit=${MAX_LIST_LIMIT + 1}`)).toBe(MAX_LIST_LIMIT)
  })

  it.each(['', 'limit=', 'limit=0', 'limit=-5', 'limit=all'])(
    'falls back to the route’s own number for "%s"',
    (query) => {
      expect(limit(query)).toBe(20)
    }
  )
})
