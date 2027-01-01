import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/package.json', () => ({ version: '3.2.2' }))

// As GitHub serves it, for the Razorpay webhook problem (shortened).
const RAZORPAY = {
  ghsa_id: 'GHSA-gvmv-2vhx-mrqq',
  summary: 'Forged Razorpay webhooks could mark invoices as paid',
  severity: 'high',
  withdrawn_at: null,
  html_url: 'https://github.com/abinauv/dental-erp/security/advisories/GHSA-gvmv-2vhx-mrqq',
  vulnerabilities: [
    {
      package: { ecosystem: 'other', name: 'ghcr.io/abinauv/dental-erp' },
      vulnerable_version_range: '>= 2.0.0, <= 3.2.2',
      patched_versions: '3.2.3',
      vulnerable_functions: [],
    },
  ],
}
const advisory = (id: string, range: string | null, patched: string | null) => ({
  ...RAZORPAY,
  ghsa_id: `GHSA-aaaa-bbbb-${id}`,
  summary: id,
  vulnerabilities: [{ vulnerable_version_range: range, patched_versions: patched }],
})

/** The module as a freshly started server has it. */
async function load() {
  vi.resetModules()
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('dental-erp.security-updates')]
  return import('@/lib/services/security-updates')
}

describe('isInRange', () => {
  it.each([
    ['2.0.0', '>= 2.0.0, <= 3.2.2', true],
    ['3.2.2', '>= 2.0.0, <= 3.2.2', true],
    ['3.2.3', '>= 2.0.0, <= 3.2.2', false],
    ['1.9.9', '>= 2.0.0, <= 3.2.2', false],
    ['3.10.0', '< 3.2.0', false],
    ['3.2.0', '<3.10.0', true],
    ['3.2.0', '> 3.2.0', false],
    ['3.2.0', '= 3.2.0', true],
    ['3.2.0', '3.2.0', true],
    // Unreadable: no false alarm.
    ['3.2.0', '< 4', false],
    ['3.2.0', 'all versions', false],
    ['3.2.0', '', false],
  ])('%s in "%s": %s', async (version, range, expected) => {
    const { isInRange } = await load()
    expect(isInRange(version, range)).toBe(expected)
  })
})

describe('securityUpdateFor', () => {
  it('names the problem and the fixed version, only to affected versions', async () => {
    const { securityUpdateFor } = await load()
    expect(securityUpdateFor('3.2.2', [RAZORPAY])).toEqual({
      current: '3.2.2',
      fixedIn: '3.2.3',
      problems: [{ id: RAZORPAY.ghsa_id, summary: RAZORPAY.summary, url: RAZORPAY.html_url }],
    })
    expect(securityUpdateFor('3.2.3', [RAZORPAY])).toBeNull()
  })

  it('asks for the version that fixes all of several problems', async () => {
    const { securityUpdateFor } = await load()
    const update = securityUpdateFor('3.2.2', [
      advisory('0001', '<= 3.9.0', '3.10.0'),
      RAZORPAY,
      advisory('0002', '<= 2.0.0', '4.0.0'), // doesn't affect it
    ])
    expect(update?.fixedIn).toBe('3.10.0')
    expect(update?.problems.map((p) => p.summary)).toEqual(['0001', RAZORPAY.summary])
  })

  it('leaves out withdrawn ones and ones without a fix', async () => {
    const { securityUpdateFor } = await load()
    expect(
      securityUpdateFor('3.2.2', [
        { ...RAZORPAY, withdrawn_at: '2027-01-02T00:00:00Z' },
        advisory('0001', '<= 3.9.0', null),
        advisory('0002', null, '3.3.0'),
      ])
    ).toBeNull()
  })
})

describe('findSecurityUpdate', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  const answer = (body: unknown, status = 200) =>
    fetchMock.mockResolvedValue({ ok: status === 200, status, json: async () => body })

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T00:00:00Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })
  const later = (hours: number) => vi.setSystemTime(Date.now() + hours * 60 * 60 * 1000)

  it('asks GitHub once for many visitors, and again after half a day', async () => {
    const { findSecurityUpdate } = await load()
    answer([RAZORPAY])
    const found = await Promise.all([findSecurityUpdate(), findSecurityUpdate()])
    expect(found.map((f) => f?.fixedIn)).toEqual(['3.2.3', '3.2.3'])
    later(11)
    await findSecurityUpdate()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    later(2)
    await findSecurityUpdate()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('sends nothing about the clinic or its version', async () => {
    const { findSecurityUpdate } = await load()
    answer([])
    await findSecurityUpdate()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/^https:\/\/api\.github\.com\/repos\/abinauv\/dental-erp\//)
    expect(init.method).toBeUndefined()
    expect(init.body).toBeUndefined()
    expect(init.headers).toEqual({
      Accept: 'application/vnd.github+json',
      'User-Agent': 'dental-erp',
    })
  })

  it('is quiet without internet, and waits an hour before trying again', async () => {
    const { findSecurityUpdate } = await load()
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))
    expect(await findSecurityUpdate()).toBeNull()
    expect(await findSecurityUpdate()).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    later(1.1)
    answer([RAZORPAY])
    expect((await findSecurityUpdate())?.fixedIn).toBe('3.2.3')
  })

  it('keeps a known warning when a later check fails', async () => {
    const { findSecurityUpdate } = await load()
    answer([RAZORPAY])
    await findSecurityUpdate()
    for (const [body, status] of [
      [{ message: 'rate limit exceeded' }, 403],
      [{ unexpected: true }, 200],
    ] as const) {
      later(13)
      answer(body, status)
      expect((await findSecurityUpdate())?.fixedIn).toBe('3.2.3')
    }
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it.each(['false', 'FALSE', '0', 'off'])('never asks with UPDATE_CHECK=%s', async (value) => {
    vi.stubEnv('UPDATE_CHECK', value)
    const { findSecurityUpdate } = await load()
    expect(await findSecurityUpdate()).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
