import { describe, expect, it } from 'vitest'
import { listLimit, listPage, MAX_LIST_LIMIT } from '@/lib/list-limit'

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

describe('listPage', () => {
  it.each([
    ['page=3', 3],
    ['', 1],
    ['page=0', 1],
    ['page=-2', 1],
    ['page=x', 1],
  ])('"%s" is page %i', (query, page) => {
    expect(listPage(new URLSearchParams(query))).toBe(page)
  })
})
