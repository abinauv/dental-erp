import { z } from 'zod'
import { version as APP_VERSION } from '@/package.json'
import { logger } from '@/lib/logger'

/**
 * Tells an installation that the version it runs has a known security problem.
 *
 * Nobody knows who runs DentalERP, so the app asks: it reads the project's
 * published security advisories from GitHub and compares their version ranges
 * with its own version. The request carries nothing about the clinic or the
 * version it runs. UPDATE_CHECK="false" turns it off.
 */
const REPOSITORY = 'abinauv/dental-erp'
const ADVISORIES_URL = `https://api.github.com/repos/${REPOSITORY}/security-advisories?state=published&per_page=100`

const HOUR = 60 * 60 * 1000
const FRESH_FOR = 12 * HOUR
// GitHub down, or a server without internet access: don't ask on every visit.
const RETRY_AFTER = HOUR
const TIMEOUT = 5000

export interface SecurityUpdate {
  /** The version this server runs. */
  current: string
  /** The oldest version in which all the problems below are fixed. */
  fixedIn: string
  problems: { id: string; summary: string; url: string }[]
}

const advisoriesSchema = z.array(
  z.object({
    ghsa_id: z.string().regex(/^GHSA(-[0-9a-z]{4}){3}$/),
    summary: z.string(),
    withdrawn_at: z.string().nullish(),
    vulnerabilities: z
      .array(
        z.object({
          vulnerable_version_range: z.string().nullish(),
          patched_versions: z.string().nullish(),
        })
      )
      .nullish(),
  })
)
type Advisories = z.infer<typeof advisoriesSchema>

function parseVersion(text: string): number[] | null {
  const match = text.trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/)
  return match ? match.slice(1).map(Number) : null
}

function compareVersions(a: number[], b: number[]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

/** Whether a version is in a range as GitHub writes them, e.g. `>= 2.0.0, <= 3.2.2`. */
export function isInRange(version: string, range: string): boolean {
  const current = parseVersion(version)
  if (!current) return false
  return range.split(',').every((condition) => {
    const match = condition.trim().match(/^(>=|<=|>|<|=)?\s*(\S+)$/)
    const limit = match && parseVersion(match[2])
    if (!limit) return false
    const order = compareVersions(current, limit)
    switch (match[1]) {
      case '>=':
        return order >= 0
      case '<=':
        return order <= 0
      case '>':
        return order > 0
      case '<':
        return order < 0
      default:
        return order === 0
    }
  })
}

/** What a server running `current` should be told, or null when it's fine. */
export function securityUpdateFor(current: string, advisories: Advisories): SecurityUpdate | null {
  let fixedIn: string | null = null
  const problems: SecurityUpdate['problems'] = []

  for (const advisory of advisories) {
    if (advisory.withdrawn_at) continue
    const affecting = advisory.vulnerabilities?.find(
      (v) => v.vulnerable_version_range && isInRange(current, v.vulnerable_version_range)
    )
    // Without a fixed version there is nothing to update to.
    const patched = affecting?.patched_versions && parseVersion(affecting.patched_versions)
    if (!patched) continue

    problems.push({
      id: advisory.ghsa_id,
      summary: advisory.summary,
      url: `https://github.com/${REPOSITORY}/security/advisories/${advisory.ghsa_id}`,
    })
    if (!fixedIn || compareVersions(patched, parseVersion(fixedIn)!) > 0) {
      fixedIn = patched.join('.')
    }
  }
  return fixedIn ? { current, fixedIn, problems } : null
}

export function updateCheckEnabled(value = process.env.UPDATE_CHECK): boolean {
  return !['false', '0', 'off', 'no'].includes((value ?? '').trim().toLowerCase())
}

// One per process: Next.js bundles this module into several server chunks.
interface Cache {
  result?: SecurityUpdate | null
  checkAgainAt?: number
  pending?: Promise<SecurityUpdate | null>
}
const CACHE_KEY = Symbol.for('dental-erp.security-updates')
const cache = ((globalThis as Record<symbol, unknown>)[CACHE_KEY] ??= {}) as Cache

async function check(): Promise<SecurityUpdate | null> {
  try {
    const response = await fetch(ADVISORIES_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'dental-erp' },
      signal: AbortSignal.timeout(TIMEOUT),
      cache: 'no-store',
    })
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
    const advisories = advisoriesSchema.parse(await response.json())
    cache.result = securityUpdateFor(APP_VERSION, advisories)
    cache.checkAgainAt = Date.now() + FRESH_FOR
  } catch (err) {
    // Keep what the last check found: a warning mustn't go away with the network.
    logger.info({ err }, '[security-updates] could not check for security updates')
    cache.checkAgainAt = Date.now() + RETRY_AFTER
  }
  return cache.result ?? null
}

/** The security update this server needs, or null. Asks GitHub at most twice a day. */
export async function findSecurityUpdate(): Promise<SecurityUpdate | null> {
  if (!updateCheckEnabled()) return null
  if (cache.checkAgainAt && Date.now() < cache.checkAgainAt) return cache.result ?? null
  cache.pending ??= check().finally(() => {
    cache.pending = undefined
  })
  return cache.pending
}
