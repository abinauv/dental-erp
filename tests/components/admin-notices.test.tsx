// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AdminNotices } from '@/components/layout/admin-notices'

const update = (id = 'GHSA-aaaa-bbbb-cccc') => ({
  type: 'security-update',
  current: '3.3.0',
  fixedIn: '3.3.1',
  problems: [{ id, summary: 'Something serious', url: `https://github.com/x/${id}` }],
})
const razorpay = { type: 'razorpay-webhook-secret' }
const DAY = 24 * 60 * 60 * 1000

describe('AdminNotices', () => {
  const serve = (...notices) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ notices }) }))
    )
  /** A new visit to the dashboard: how many notices does it show? */
  async function visit() {
    cleanup()
    render(<AdminNotices />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    return screen.queryAllByRole('alert').length
  }
  const hideFirst = () =>
    fireEvent.click(screen.getAllByRole('button', { name: 'Hide for now' })[0])

  beforeEach(() => localStorage.clear())
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('says which version to update to, and links to the details', async () => {
    serve(update())
    expect(await visit()).toBe(1)
    expect(screen.getByText(/please update to 3\.3\.1 or later/)).toBeInTheDocument()
    expect(screen.getByText(/runs DentalERP 3\.3\.0/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Something serious' })).toHaveAttribute(
      'href',
      'https://github.com/x/GHSA-aaaa-bbbb-cccc'
    )
  })

  it('sends Razorpay clinics to the setting', async () => {
    serve(razorpay)
    expect(await visit()).toBe(1)
    expect(screen.getByRole('link')).toHaveAttribute('href', '/settings/billing')
  })

  it('hides each for a while only: a security update for a day, Razorpay for a week', async () => {
    serve(update(), razorpay)
    expect(await visit()).toBe(2)
    hideFirst()
    hideFirst()
    expect(screen.queryAllByRole('alert')).toHaveLength(0)
    expect(await visit()).toBe(0)

    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + DAY + 1000)
    expect(await visit()).toBe(1)
    expect(screen.getByText(/please update to/)).toBeInTheDocument()
    vi.spyOn(Date, 'now').mockReturnValue(now + 7 * DAY + 1000)
    expect(await visit()).toBe(2)
  })

  it('shows a new problem even while an older one is hidden', async () => {
    serve(update())
    await visit()
    hideFirst()
    serve(update('GHSA-dddd-eeee-ffff'))
    expect(await visit()).toBe(1)
  })

  it('stays out of the way when the request fails or the storage is broken', async () => {
    localStorage.setItem('dental-erp.hidden-notices', '{not json')
    serve(razorpay)
    expect(await visit()).toBe(1)
    for (const failing of [
      vi.fn(async () => ({ ok: false })),
      vi.fn(async () => Promise.reject(new TypeError('failed'))),
    ]) {
      vi.stubGlobal('fetch', failing)
      expect(await visit()).toBe(0)
    }
  })
})
