/**
 * Which role each API route answers. The menu and proxy.ts decide which screens a
 * role opens; the routes behind those screens must say the same, because the
 * server is the only check that counts.
 *
 * Every role is tried on every route below: the listed ones get past the check,
 * and the others get 403 before anything but their own account is read.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const ROLES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT', 'LAB_TECH']

const state = vi.hoisted(() => ({ role: 'ADMIN', touched: [] as string[] }))

vi.mock('@/lib/auth', () => ({
  auth: { api: { getSession: async () => ({ user: { id: 'user-1', staffId: 'staff-1' } }) } },
}))

vi.mock('@/lib/prisma', () => {
  const empty = (method: string) =>
    method === 'findMany' || method === 'groupBy' ? [] : method === 'count' ? 0 : null
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_, method: string) => async () => {
          if (name === 'user' && method === 'findUnique') {
            const hospital = { isActive: true }
            return { role: state.role, hospitalId: 'clinic-1', isActive: true, hospital }
          }
          state.touched.push(`${name}.${method}`)
          return empty(method)
        },
      }
    )
  const prisma: any = new Proxy(
    {},
    {
      get: (_, name: string) => {
        if (name === 'then') return undefined
        if (name === '$transaction') {
          return async (work: any) =>
            typeof work === 'function' ? work(prisma) : Promise.all(work)
        }
        if (name.startsWith('$')) return async () => []
        return model(name)
      },
    }
  )
  return { default: prisma, prisma }
})

const ADMIN = ['ADMIN']
const CLINICAL = ['ADMIN', 'DOCTOR']
const LAB = ['ADMIN', 'DOCTOR', 'LAB_TECH']
const BILLING = ['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST']
const REPORTS = ['ADMIN', 'ACCOUNTANT', 'DOCTOR']
const MESSAGES = ['ADMIN', 'RECEPTIONIST']
const VIDEO = ['ADMIN', 'DOCTOR', 'RECEPTIONIST']

type Load = () => Promise<Record<string, unknown>>
const routes: [string, Load, Record<string, string[]>][] = [
  ['patients/[id]', () => import('@/app/api/patients/[id]/route'), { DELETE: ADMIN }],
  [
    'patients/[id]/allergies',
    () => import('@/app/api/patients/[id]/allergies/route'),
    { PUT: ['ADMIN', 'DOCTOR', 'RECEPTIONIST'] },
  ],
  [
    'appointments/[id]',
    () => import('@/app/api/appointments/[id]/route'),
    { DELETE: ['ADMIN', 'RECEPTIONIST'] },
  ],
  [
    'appointments/waitlist',
    () => import('@/app/api/appointments/waitlist/route'),
    { POST: VIDEO, DELETE: VIDEO },
  ],

  [
    'inventory/alerts',
    () => import('@/app/api/inventory/alerts/route'),
    { GET: ADMIN, POST: ADMIN },
  ],
  ['inventory/categories', () => import('@/app/api/inventory/categories/route'), { GET: ADMIN }],
  ['inventory/items', () => import('@/app/api/inventory/items/route'), { GET: ADMIN, POST: ADMIN }],
  [
    'inventory/items/[id]',
    () => import('@/app/api/inventory/items/[id]/route'),
    { GET: ADMIN, PUT: ADMIN, DELETE: ADMIN },
  ],
  ['inventory/reports', () => import('@/app/api/inventory/reports/route'), { GET: ADMIN }],
  [
    'inventory/suppliers',
    () => import('@/app/api/inventory/suppliers/route'),
    { GET: ADMIN, POST: ADMIN },
  ],
  [
    'inventory/suppliers/[id]',
    () => import('@/app/api/inventory/suppliers/[id]/route'),
    { GET: ADMIN, PUT: ADMIN, DELETE: ADMIN },
  ],
  [
    'inventory/transactions',
    () => import('@/app/api/inventory/transactions/route'),
    { GET: ADMIN, POST: ADMIN },
  ],

  ['lab-orders', () => import('@/app/api/lab-orders/route'), { GET: LAB, POST: LAB }],
  [
    'lab-orders/[id]',
    () => import('@/app/api/lab-orders/[id]/route'),
    { GET: LAB, PUT: LAB, DELETE: LAB },
  ],
  [
    'lab-orders/[id]/status',
    () => import('@/app/api/lab-orders/[id]/status/route'),
    { PATCH: LAB },
  ],
  ['lab-vendors', () => import('@/app/api/lab-vendors/route'), { GET: LAB, POST: LAB }],
  [
    'lab-vendors/[id]',
    () => import('@/app/api/lab-vendors/[id]/route'),
    { GET: LAB, PUT: LAB, DELETE: LAB },
  ],

  ['treatments', () => import('@/app/api/treatments/route'), { GET: CLINICAL, POST: CLINICAL }],
  ['treatments/[id]', () => import('@/app/api/treatments/[id]/route'), { GET: CLINICAL }],
  ['treatment-plans', () => import('@/app/api/treatment-plans/route'), { GET: CLINICAL }],
  ['treatment-plans/[id]', () => import('@/app/api/treatment-plans/[id]/route'), { GET: CLINICAL }],
  ['prescriptions', () => import('@/app/api/prescriptions/route'), { GET: CLINICAL }],
  ['prescriptions/[id]', () => import('@/app/api/prescriptions/[id]/route'), { GET: CLINICAL }],

  ['invoices', () => import('@/app/api/invoices/route'), { GET: BILLING }],
  ['invoices/[id]', () => import('@/app/api/invoices/[id]/route'), { GET: BILLING }],
  [
    'invoices/[id]/payments',
    () => import('@/app/api/invoices/[id]/payments/route'),
    { GET: BILLING },
  ],
  ['payments', () => import('@/app/api/payments/route'), { GET: BILLING }],
  ['payments/[id]', () => import('@/app/api/payments/[id]/route'), { GET: BILLING }],
  [
    'payments/create-order',
    () => import('@/app/api/payments/create-order/route'),
    { POST: BILLING },
  ],
  ['payments/link', () => import('@/app/api/payments/link/route'), { POST: BILLING }],
  ['payments/verify', () => import('@/app/api/payments/verify/route'), { POST: BILLING }],
  ['payment-plans', () => import('@/app/api/payment-plans/route'), { GET: BILLING }],
  ['payment-plans/[id]', () => import('@/app/api/payment-plans/[id]/route'), { GET: BILLING }],
  ['insurance-claims', () => import('@/app/api/insurance-claims/route'), { GET: BILLING }],
  [
    'insurance-claims/[id]',
    () => import('@/app/api/insurance-claims/[id]/route'),
    { GET: BILLING },
  ],
  [
    'billing/unbilled-treatments',
    () => import('@/app/api/billing/unbilled-treatments/route'),
    { GET: BILLING },
  ],
  ['reports/analytics', () => import('@/app/api/reports/analytics/route'), { GET: REPORTS }],
  ['reports/export', () => import('@/app/api/reports/export/route'), { GET: REPORTS }],

  ['crm/dashboard', () => import('@/app/api/crm/dashboard/route'), { GET: MESSAGES }],
  ['crm/segments', () => import('@/app/api/crm/segments/route'), { GET: ADMIN }],
  [
    'communications/email',
    () => import('@/app/api/communications/email/route'),
    { GET: MESSAGES, POST: MESSAGES },
  ],
  [
    'communications/sms',
    () => import('@/app/api/communications/sms/route'),
    { GET: MESSAGES, POST: MESSAGES },
  ],
  [
    'communications/sms/bulk',
    () => import('@/app/api/communications/sms/bulk/route'),
    { POST: MESSAGES },
  ],
  [
    'communications/surveys/[id]',
    () => import('@/app/api/communications/surveys/[id]/route'),
    { GET: CLINICAL },
  ],
  [
    'communications/surveys/[id]/responses',
    () => import('@/app/api/communications/surveys/[id]/responses/route'),
    { GET: CLINICAL },
  ],

  ['video/consultations', () => import('@/app/api/video/consultations/route'), { GET: VIDEO }],
  [
    'video/consultations/[id]',
    () => import('@/app/api/video/consultations/[id]/route'),
    { GET: VIDEO },
  ],
  ['video/token', () => import('@/app/api/video/token/route'), { GET: VIDEO }],

  // About one person: for admins, and for that person (staff-1 is the caller).
  [
    'staff/[id]/performance',
    () => import('@/app/api/staff/[id]/performance/route'),
    { GET: ADMIN },
  ],
  ['staff/[id]/documents', () => import('@/app/api/staff/[id]/documents/route'), { GET: ADMIN }],
]

routes.push([
  'insurance-providers',
  () => import('@/app/api/insurance-providers/route'),
  { GET: BILLING, POST: ADMIN },
])

const cases = routes.flatMap(([path, load, methods]) =>
  Object.entries(methods).map(([method, allowed]) => ({
    name: `${method} ${path}`,
    method,
    load,
    allowed,
  }))
)

describe('roles per route', () => {
  beforeEach(() => {
    state.touched = []
  })

  it.each(cases)('$name', async ({ method, load, allowed }) => {
    const handler = (await load())[method] as (req: unknown, ctx: unknown) => Promise<Response>
    for (const role of ROLES) {
      state.role = role
      state.touched = []
      const request = new NextRequest('http://localhost/api/x?consultationId=c1', {
        method,
        ...(method !== 'GET' && { body: '{}' }),
      })
      const response = await handler(request, { params: Promise.resolve({ id: 'row-1' }) })

      if (allowed.includes(role)) {
        expect(response.status, `${role} is let in`).not.toBe(403)
      } else {
        expect(response.status, `${role} is refused`).toBe(403)
        expect(state.touched, `${role} reads nothing`).toEqual([])
      }
    }
  })
})
