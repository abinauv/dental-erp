// @ts-nocheck
// Billing for staff who can't see the clinic's finances, and the staff
// invitations page (Staff → Invites, which used to be a missing page).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import React from 'react'

const session = vi.hoisted(() => ({ role: 'RECEPTIONIST' }))
vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({ data: { user: { id: 'u1', role: session.role } } }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}))
vi.mock('@/components/ui/export-menu', () => ({ ExportMenu: () => <button>Export</button> }))
vi.mock('recharts', () => {
  const Noop = ({ children }) => <div>{children}</div>
  const names =
    'ResponsiveContainer BarChart Bar LineChart Line PieChart Pie Cell XAxis YAxis CartesianGrid Tooltip Legend AreaChart Area'
  return Object.fromEntries(names.split(' ').map((n) => [n, Noop]))
})

import BillingPage from '@/app/(dashboard)/billing/page'
import StaffInvitesPage from '@/app/(dashboard)/staff/invites/page'

const links = () => screen.getAllByRole('link').map((a) => a.getAttribute('href'))

describe('billing overview', () => {
  beforeEach(() => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }))
  })

  it('shows a receptionist only the billing pages they can open, and no finances', async () => {
    session.role = 'RECEPTIONIST'
    await act(async () => {
      render(<BillingPage />)
    })
    const called = global.fetch.mock.calls.map(([url]) => String(url))
    expect(called.some((url) => url.startsWith('/api/billing/reports'))).toBe(false)
    expect(screen.queryByText('Error')).not.toBeInTheDocument()
    expect(links()).toEqual(
      expect.arrayContaining(['/billing/invoices', '/billing/payments', '/billing/payment-plans'])
    )
    for (const hidden of [
      '/billing/insurance',
      '/billing/insurance/providers',
      '/billing/reports',
    ]) {
      expect(links()).not.toContain(hidden)
    }
  })

  it('shows an admin the financial summary and every billing page', async () => {
    session.role = 'ADMIN'
    const zero = { amount: 0, count: 0 }
    global.fetch = vi.fn(async (url) => ({
      ok: true,
      json: async () =>
        String(url).includes('type=summary')
          ? {
              summary: {
                totalBilled: 1180,
                totalDiscounts: 0,
                invoiceCount: 1,
                totalCollected: 1180,
                paymentCount: 1,
                totalOutstanding: 0,
                outstandingInvoices: 0,
                insuranceClaimed: 0,
                insuranceSettled: 0,
                insuranceClaimCount: 0,
              },
              breakdowns: { byPaymentMethod: [], byInvoiceStatus: [] },
            }
          : String(url).includes('type=outstanding')
            ? {
                aging: {
                  current: zero,
                  days1_30: zero,
                  days31_60: zero,
                  days61_90: zero,
                  over90: zero,
                },
                totals: { totalOutstanding: 0, invoiceCount: 0 },
                invoices: [],
              }
            : {},
    }))
    await act(async () => {
      render(<BillingPage />)
    })
    const called = global.fetch.mock.calls.map(([url]) => String(url))
    expect(called.some((url) => url.startsWith('/api/billing/reports?type=summary'))).toBe(true)
    expect(links()).toEqual(
      expect.arrayContaining([
        '/billing/insurance',
        '/billing/insurance/pre-auth',
        '/billing/reports',
      ])
    )
  })
})

describe('staff invitations', () => {
  const day = 86400000
  const invites = [
    {
      id: 'i1',
      email: 'new@clinic.test',
      name: 'Neha',
      role: 'DOCTOR',
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 3 * day).toISOString(),
      createdAt: new Date().toISOString(),
      acceptedAt: null,
    },
    {
      id: 'i2',
      email: 'late@clinic.test',
      name: 'Ravi',
      role: 'ACCOUNTANT',
      status: 'PENDING',
      expiresAt: new Date(Date.now() - day).toISOString(),
      createdAt: new Date(Date.now() - 8 * day).toISOString(),
      acceptedAt: null,
    },
    {
      id: 'i3',
      email: 'in@clinic.test',
      name: 'Meena',
      role: 'LAB_TECH',
      status: 'ACCEPTED',
      expiresAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      acceptedAt: new Date().toISOString(),
    },
  ]

  it('lists invitations with their state, and resends a pending one', async () => {
    global.fetch = vi.fn(async (url, init) => {
      if (init?.method === 'POST') return { ok: true, json: async () => ({ emailSent: true }) }
      return { ok: true, json: async () => ({ invites }) }
    })
    await act(async () => {
      render(<StaffInvitesPage />)
    })
    expect(await screen.findByText('Neha')).toBeInTheDocument()
    expect(screen.getByText('Pending')).toBeInTheDocument()
    // Still pending in the database, but past its date.
    expect(screen.getByText('Expired')).toBeInTheDocument()
    expect(screen.getByText('Accepted')).toBeInTheDocument()
    // Pending ones can be resent or cancelled; the accepted one can't.
    expect(screen.getAllByRole('button', { name: 'Resend' })).toHaveLength(2)

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Resend' })[0])
    })
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith('/api/staff-invites/i1', { method: 'POST' })
    )
  })

  it('invites someone new', async () => {
    global.fetch = vi.fn(async (url, init) => {
      if (init?.method === 'POST') return { ok: true, json: async () => ({ emailSent: false }) }
      return { ok: true, json: async () => ({ invites: [] }) }
    })
    await act(async () => {
      render(<StaffInvitesPage />)
    })
    expect(await screen.findByText('No invitations yet')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Invite staff' })[0])
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Asha Rao' } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'asha@clinic.test' } })
    expect(screen.getByRole('button', { name: 'Send invitation' })).toBeDisabled()
  })
})
