// @ts-nocheck
/**
 * The clinic's revenue is for the roles with Billing or Reports. Every amount in the
 * clinic here can be recognised; the dashboard, its page and the chat are asked as
 * each role, and searched for it. Left out means missing: never 0, and never a figure
 * that it could be worked out from.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'
import { NextRequest } from 'next/server'
import prisma from '../__mocks__/prisma'

const state = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))
vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: async (roles) =>
    roles && !roles.includes(state.role)
      ? { error: Response.json({}, { status: 403 }), user: null, hospitalId: null }
      : { error: null, user: { id: 'u1', role: state.role }, hospitalId: 'h1' },
}))
vi.mock('@/components/ai/insights-panel', () => ({ InsightsPanel: () => null }))
// Draws nothing, but says what it was given
vi.mock('@/components/charts/charts', () => {
  const Part = ({ children, ...given }) => (
    <div>
      {JSON.stringify(given)}
      {children}
    </div>
  )
  return { Charts: ({ children }) => children(new Proxy({}, { get: () => Part })) }
})

import { GET as dashboard } from '@/app/api/dashboard/stats/route'
import { GET as briefing } from '@/app/api/ai/briefing/route'
import { buildContext, serializeContext } from '@/lib/ai/context-builder'
import { executeIntent } from '@/lib/ai/command-executors'
import DashboardPage from '@/app/(dashboard)/dashboard/page'
import { RoleProvider } from '@/components/layout/role-context'
import { getNavigationForRole } from '@/config/nav'

const ROLES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT', 'LAB_TECH']
// Whoever has one of the two menus sees money
const WITH_MONEY = ROLES.filter((role) => {
  const menu = getNavigationForRole(role).flatMap((s) => s.items.map((i) => i.href))
  return menu.includes('/billing') || menu.includes('/reports')
})
const WITHOUT = [...ROLES.filter((role) => !WITH_MONEY.includes(role)), 'SOMETHING_NEW']

// 7 in every digit: 777, 7,777 or 7.77 lakh can't come from anything else
const AMOUNT = /7[7,.]{2,}7/
const MONEY_WORDS = /revenue|payment|₹|receivable|invoice|collected|profit/i

beforeEach(() => {
  vi.clearAllMocks()
  prisma.$queryRaw.mockImplementation(async (sql) => {
    const text = sql.join('?')
    if (text.includes('`Patient`')) return [{ total: 50, thisMonth: 5, prevMonth: 4 }]
    if (text.includes('`Payment`') && text.includes('prevMonth')) {
      return [{ total: '777777', thisMonth: '77777', today: '7777', prevMonth: '70000' }]
    }
    if (text.includes('DATE_FORMAT')) return [{ month: '2027-01', revenue: '77777' }]
    if (text.includes('`Payment`')) return [{ date: '2027-01-05', revenue: '7777' }]
    if (text.includes('`Procedure`')) return [{ name: 'Scaling', count: 3, revenue: '77777' }]
    return []
  })
  prisma.invoice.aggregate.mockResolvedValue({ _sum: { totalAmount: 77777 } })
  prisma.payment.aggregate.mockResolvedValue({ _sum: { amount: 7777 } })
  prisma.invoice.count.mockResolvedValue(7777)
  for (const model of ['appointment', 'patient', 'labOrder'])
    prisma[model].count.mockResolvedValue(2)
  prisma.appointment.groupBy.mockResolvedValue([{ status: 'COMPLETED', _count: { status: 2 } }])
  prisma.appointment.findMany.mockResolvedValue([])
  prisma.inventoryItem.findMany.mockResolvedValue([])
  prisma.patientRiskScore.findFirst.mockResolvedValue(null)
  const patient = {
    id: 'p1',
    patientId: 'P1',
    firstName: 'A',
    lastName: 'B',
    medicalHistory: null,
    treatmentPlans: [],
    appointments: [],
    invoices: [{ balanceAmount: 77777 }],
  }
  prisma.patient.findFirst.mockResolvedValue(patient)
  prisma.patient.findUnique.mockResolvedValue(patient)
})

const stats = async () => (await dashboard(new NextRequest('http://localhost/x'))).json()
const chat = async (intent, params = {}) =>
  JSON.stringify(await executeIntent(intent, params, { hospitalId: 'h1', role: state.role }))
const PLACES = {
  'the dashboard’s figures': async () => JSON.stringify(await stats()),
  'the dashboard': async () => {
    const answer = await stats()
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => answer }))
    const { unmount } = render(
      <RoleProvider value={state.role}>
        <DashboardPage />
      </RoleProvider>
    )
    await screen.findByText('Total Patients')
    const text = document.body.textContent
    unmount()
    return text
  },
  'the chat’s daily summary': () => chat('daily_summary'),
  'the chat’s patient lookup': () => chat('check_patient', { query: 'A' }),
  'what the chat knows about a patient': async () => {
    const who = { userId: 'u1', userName: 'A', userRole: state.role }
    const clinic = { hospitalId: 'h1', hospitalName: 'Clinic', hospitalPlan: 'FREE' }
    return serializeContext(await buildContext({ ...who, ...clinic, patientId: 'p1' }))
  },
}

it('is for the roles with Billing or Reports', () => {
  expect(WITH_MONEY).toEqual(['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT'])
})

describe.each(Object.entries(PLACES))('%s', (_, read) => {
  it.each(WITH_MONEY)('shows %s the money', async (role) => {
    state.role = role
    expect(await read()).toMatch(AMOUNT)
  })

  it.each(WITHOUT)('has none of it for %s', async (role) => {
    state.role = role
    const text = await read()
    expect(text.match(AMOUNT)?.[0] ?? null, text).toBeNull()
  })
})

describe.each(WITHOUT)('for %s', (role) => {
  beforeEach(() => void (state.role = role))

  it('the figures are missing, and the answer says so', async () => {
    const { data } = await stats()
    expect(data.moneyAccess).toBe('none')
    expect(Object.keys(data.overview).filter((key) => MONEY_WORDS.test(key))).toEqual([])
    expect(Object.keys(data.charts)).toEqual(['appointmentsByStatus', 'topProcedures'])
    expect(data.charts.topProcedures).toEqual([{ name: 'Scaling', count: 3 }])
    // What stays is there
    expect(data.overview).toMatchObject({ totalPatients: 50, todayAppointments: 2 })
  })

  it('the money isn’t even read', async () => {
    await stats()
    await chat('daily_summary')
    expect(prisma.invoice.aggregate).not.toHaveBeenCalled()
    expect(prisma.payment.aggregate).not.toHaveBeenCalled()
    expect(prisma.invoice.count).not.toHaveBeenCalled()
    for (const [sql] of prisma.$queryRaw.mock.calls) expect(sql.join('?')).not.toMatch(/`Payment`/)
  })

  it('the page has no empty box, and no button to a page that won’t open', async () => {
    const text = await PLACES['the dashboard']()
    expect(text.match(MONEY_WORDS)?.[0] ?? null, text).toBeNull()
    expect(text).not.toMatch(/View Reports|View Inventory/)
    expect(text).toMatch(/Total Patients.*Today's Appointments.*Top Procedures/)
  })

  it('the chat hears that it isn’t shown, not that it is zero', async () => {
    // A role that the chat doesn't know runs nothing at all
    if (!ROLES.includes(role)) return expect(await chat('daily_summary')).toMatch(/"success":false/)
    expect(JSON.parse(await chat('daily_summary')).summary.billing).toBe('not shown to this role')
    expect(JSON.parse(await chat('check_patient', { query: 'A' })).summary).toMatchObject({
      outstandingBalance: 'not shown to this role',
    })
    expect(await chat('show_revenue')).not.toMatch(AMOUNT)
  })

  it('there is no briefing', async () => {
    expect((await briefing()).status).toBe(403)
  })
})
