/** The most rows a list returns at once, whatever the request asks for. */
export const MAX_LIST_LIMIT = 1000

/** The `limit` of a list request, between 1 and MAX_LIST_LIMIT. */
export function listLimit(searchParams: URLSearchParams, fallback: number): number {
  const asked = parseInt(searchParams.get('limit') ?? '', 10)
  return asked > 0 ? Math.min(asked, MAX_LIST_LIMIT) : fallback
}

/** The `page` of a list request, from 1. */
export function listPage(searchParams: URLSearchParams): number {
  const asked = parseInt(searchParams.get('page') ?? '', 10)
  return asked > 0 ? Math.min(asked, 100_000) : 1
}
