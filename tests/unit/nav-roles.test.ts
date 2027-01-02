// @ts-nocheck
// A menu entry, the page behind it (proxy.ts) and the API the page calls have to
// agree on who may use it. Otherwise people meet links that bounce back to the
// dashboard, or pages that open and can't load anything.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import prisma from '@/tests/__mocks__/prisma'

const session = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('better-auth/cookies', () => ({ getSessionCookie: () => 'session' }))
vi.mock('@/lib/auth', () => ({
  auth: { api: { getSession: async () => ({ user: { role: session.role } }) } },
}))
// The real role check, for a signed-in person of this clinic.
vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: async (roles?: string[]) => {
    const user = { id: 'u1', role: session.role }
    return roles && !roles.includes(session.role)
      ? { error: Response.json({}, { status: 403 }), user: null, hospitalId: null, session: null }
      : { error: null, user, hospitalId: 'h1', session: { user } }
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))

import proxy from '@/proxy'
import { getNavigationForRole, navigation } from '@/config/nav'

const ROLES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT', 'LAB_TECH']

const opens = async (path: string) => {
  const res = await proxy(new NextRequest(`http://localhost${path}`))
  return !res.headers.get('location')
}
const linked = (role: string) =>
  getNavigationForRole(role).flatMap((s) =>
    s.items.flatMap((i) => [i.href, ...(i.subItems ?? []).map((p) => p.href)])
  )
const who = async (may: () => Promise<boolean>) => {
  const roles = []
  for (const role of ROLES) {
    session.role = role
    if (await may()) roles.push(role)
  }
  return roles
}

beforeEach(() => vi.clearAllMocks())

describe('every menu entry', () => {
  it.each(ROLES)('opens for %s', async (role) => {
    session.role = role
    for (const path of linked(role)) expect([path, await opens(path)]).toEqual([path, true])
  })
})

describe('the pages that had no link', () => {
  const ADMIN = ['ADMIN']
  const everyone = ROLES
  it.each([
    ['/appointments/queue', everyone],
    ['/appointments/waitlist', ['ADMIN', 'DOCTOR', 'RECEPTIONIST']],
    ['/communications/analytics', ADMIN],
    ['/communications/automations', ADMIN],
    ['/communications/feedback', ADMIN],
    ['/reports/audit-log', ADMIN],
    ['/settings/ai', ADMIN],
    ['/settings/pricing', ADMIN],
    ['/staff/invites', ADMIN],
  ])('%s is linked for those who can open it, and only for them', async (path, roles) => {
    expect(await who(() => opens(path))).toEqual(roles)
    expect(ROLES.filter((role) => linked(role).includes(path))).toEqual(roles)
  })

  // What each page calls: reading it, and the main thing one does there.
  const ask = (method = 'GET') =>
    new NextRequest('http://localhost/a', method === 'GET' ? {} : { method, body: '{}' })
  const id = { params: Promise.resolve({ id: 'x' }) }
  it.each([
    [
      '/appointments/queue',
      [
        async () => (await import('@/app/api/appointments/today/route')).GET(ask()),
        async () =>
          (await import('@/app/api/appointments/[id]/check-in/route')).POST(ask('POST'), id),
      ],
    ],
    [
      '/appointments/waitlist',
      [
        async () => (await import('@/app/api/appointments/waitlist/route')).GET(ask()),
        async () => (await import('@/app/api/appointments/waitlist/route')).POST(ask('POST')),
      ],
    ],
    [
      '/communications/analytics',
      [async () => (await import('@/app/api/communications/analytics/route')).GET(ask())],
    ],
    [
      '/communications/automations',
      [
        async () => (await import('@/app/api/communications/automations/route')).GET(ask()),
        async () => (await import('@/app/api/communications/automations/route')).POST(ask('POST')),
      ],
    ],
    [
      '/communications/feedback',
      [async () => (await import('@/app/api/communications/feedback/analytics/route')).GET(ask())],
    ],
    ['/reports/audit-log', [async () => (await import('@/app/api/audit-log/route')).GET(ask())]],
    [
      '/settings/ai',
      [
        async () => (await import('@/app/api/settings/route')).GET(ask()),
        async () => (await import('@/app/api/settings/route')).PUT(ask('PUT')),
      ],
    ],
    [
      '/settings/pricing',
      [async () => (await import('@/app/api/ai/pricing-suggestions/route')).GET(ask())],
    ],
    [
      '/staff/invites',
      [
        async () => (await import('@/app/api/staff-invites/route')).GET(ask()),
        async () => (await import('@/app/api/staff-invites/route')).POST(ask('POST')),
      ],
    ],
  ])('the API behind %s lets the same roles in', async (path, calls) => {
    // Without data it may fail further on; here only being turned away counts.
    const letIn = (call) =>
      call().then(
        (res) => res.status !== 403,
        () => true
      )
    const allowed = await who(async () => (await Promise.all(calls.map(letIn))).every(Boolean))
    expect(allowed).toEqual(ROLES.filter((role) => linked(role).includes(path)))
  })
})

describe('the tabs above a page', () => {
  it('belong to sections whose first page is the section itself', () => {
    const tabs = navigation.flatMap((s) => s.items).filter((i) => i.tabs)
    expect(tabs.map((i) => i.title)).toEqual(['Appointments', 'Communications', 'Staff', 'Reports'])
    for (const section of tabs) expect(section.subItems[0].href).toBe(section.href)
  })
})
