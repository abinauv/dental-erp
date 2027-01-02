/**
 * Everyone reads only the AI insights and notices that their menus cover.
 *
 * The app's own jobs write into a store here, from a clinic whose every figure and
 * name can be recognised, with a model that repeats all it is given under every
 * label. Then each role asks, and the answers are searched for what it must not see.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({ role: 'ADMIN' }))

vi.mock('@/lib/auth', () => ({
  auth: { api: { getSession: async () => ({ user: { id: 'user-1' } }) } },
}))
vi.mock('@/lib/cron-auth', () => ({ isCronRequest: () => true }))
vi.mock('@/lib/ai/settings', () => ({
  getAISettings: async () => ({ enabled: true, morningBriefing: true, monthlyBudget: 0 }),
}))

/** Under which labels, and in which fields, the model repeats what it was given. */
const LABELS = ['REVENUE', 'CLINICAL', 'OPERATIONAL', 'PATIENT', 'STAFFING', 'INVENTORY']
vi.mock('@/lib/ai/openrouter', async (original) => ({
  ...(await original<object>()),
  complete: async ([{ content }]: { content: string }[]) => ({
    model: 'model',
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    content: content.includes('insight engine')
      ? JSON.stringify(
          LABELS.flatMap((category) => [
            { category, severity: 'CRITICAL', title: content, description: 'x' },
            // Also under the title of an insight that everyone may read
            {
              category,
              severity: 'CRITICAL',
              title: 'Patient Recall Required',
              description: content,
            },
          ])
        )
      : content.includes('suggestion engine')
        ? JSON.stringify([{ title: content, description: content, action: 'general' }])
        : // Not the JSON that the forecasts ask for: they work it out themselves then
          content,
  }),
}))

const store = vi.hoisted(() => {
  const rows: Record<string, any[]> = { aIInsight: [], notification: [] }
  // As the database compares: nothing is unequal to NULL, or not in a list with it
  const fits = (value: any, wanted: any): boolean => {
    if (wanted === null || typeof wanted !== 'object' || wanted instanceof Date) {
      return value === wanted
    }
    if (value === null || value === undefined) return false
    return Object.entries<any>(wanted).every(([rule, operand]) =>
      rule === 'in'
        ? operand.includes(value)
        : rule === 'notIn'
          ? !operand.includes(value)
          : rule === 'gte'
            ? value >= operand
            : (() => {
                throw new Error(`The stand-in does not know ${rule}`)
              })()
    )
  }
  const matches = (row: any, where: any = {}): boolean =>
    Object.entries<any>(where).every(([name, wanted]) =>
      name === 'OR' ? wanted.some((part: any) => matches(row, part)) : fits(row[name], wanted)
    )
  const pick = (row: any, select: any) =>
    select ? Object.fromEntries(Object.keys(select).map((name) => [name, row[name]])) : row
  const table = (name: string) => ({
    create: async ({ data, select }: any) => {
      const row = {
        id: `${name}-${rows[name].length}`,
        createdAt: new Date(),
        dismissed: false,
        actionTaken: false,
        isRead: false,
        entityType: null,
        entityId: null,
        ...data,
      }
      rows[name].push(row)
      return pick(row, select)
    },
    findMany: async ({ where, select, take }: any) =>
      rows[name]
        .filter((row) => matches(row, where))
        .slice(0, take)
        .map((row) => pick(row, select)),
    count: async ({ where }: any) => rows[name].filter((row) => matches(row, where)).length,
    updateMany: async () => ({ count: 1 }),
  })
  return { rows, table }
})

vi.mock('@/lib/prisma', async () => {
  const { Prisma } = await import('@/lib/generated/prisma/client')
  const { standIn } = await import('../helpers/schema-db')
  const long = new Date(Date.now() - 30 * 864e5)
  const base = standIn(Prisma.Decimal, () => ({
    Hospital: { id: 'clinic-1', timezone: 'Asia/Kolkata', currency: 'INR' },
    User: {
      id: 'user-1',
      role: state.role,
      hospitalId: 'clinic-1',
      isActive: true,
      mustChangePassword: false,
    },
    Payment: { amount: new Prisma.Decimal(77004) },
    Invoice: {
      patientId: 'Patient.id',
      totalAmount: new Prisma.Decimal(77001),
      paidAmount: new Prisma.Decimal(77002),
      balanceAmount: new Prisma.Decimal(77003),
      status: 'OVERDUE',
      createdAt: long,
    },
    InventoryItem: { currentStock: 88001, reorderLevel: 99999, minimumStock: 99999 },
    PatientRiskScore: { overallScore: 99 },
  }))
  const db = new Proxy(base, {
    get: (target: any, name: string) =>
      name in store.rows
        ? store.table(name)
        : // The stand-in's totals are empty
          name === 'stockTransaction'
          ? {
              findMany: target.stockTransaction.findMany,
              groupBy: async () => [
                { itemId: 'InventoryItem.id', _sum: { quantity: new Prisma.Decimal(88002) } },
              ],
            }
          : target[name],
  })
  return { default: db, prisma: db }
})

import { GET as insights, POST as analyse } from '@/app/api/ai/insights/route'
import { GET as briefing } from '@/app/api/ai/briefing/route'
import { GET as suggestions } from '@/app/api/ai/suggestions/route'
import { GET as usage } from '@/app/api/ai/usage/route'
import { GET as cashFlow } from '@/app/api/ai/cashflow-forecast/route'
import { GET as stockForecast } from '@/app/api/ai/inventory-forecast/route'
import { GET as segments } from '@/app/api/ai/patient-segments/route'
import { GET as pricing } from '@/app/api/ai/pricing-suggestions/route'
import { GET as noShowRisk } from '@/app/api/ai/no-show-risk/route'
import { POST as claimAnalysis } from '@/app/api/ai/claim-analysis/route'
import { GET as notices, PUT as readNotices } from '@/app/api/notifications/route'
import { GET as briefingJob } from '@/app/api/cron/briefing/route'
import { GET as inventoryJob } from '@/app/api/cron/inventory/route'
import { GET as recallJob } from '@/app/api/cron/recall/route'
import { GET as collectionsJob } from '@/app/api/cron/collections/route'
import { dispatchEvent, type EventType } from '@/lib/ai/event-dispatcher'
import { mayReadInsight } from '@/lib/ai/insight-access'
import { navigation } from '@/config/nav'

const ROLES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT', 'LAB_TECH'] as const
type Role = (typeof ROLES)[number]

/** What gives each kind of thing away, in a text or in `data`. */
const MARKS = {
  money: /77,?00[1-4]|66001|Invoice\.|invoiceSummary|overdueCount|Overdue invoices: /,
  stock: /InventoryItem\.|88001|88002|ITEM-MARK/,
  lab: /VENDOR-MARK/,
  patient: /Patient\.(first|last)Name|PATIENT-MARK|TreatmentPlan\.title/,
}
type Kind = keyof typeof MARKS
const MAY: Record<Role, Kind[]> = {
  ADMIN: ['money', 'stock', 'lab', 'patient'],
  DOCTOR: ['money', 'lab', 'patient'],
  RECEPTIONIST: ['money', 'patient'],
  ACCOUNTANT: ['money'],
  LAB_TECH: ['lab'],
}
const kinds = Object.keys(MARKS) as Kind[]
const seen = (text: string) => kinds.filter((kind) => MARKS[kind].test(text))

/** The roles that have any of these pages in their menu. */
const menu = (...pages: string[]) => {
  const items = navigation
    .flatMap((section) => section.items)
    .flatMap((item) => [
      item,
      ...(item.subItems ?? []).map((sub) => ({ ...sub, roles: sub.roles ?? item.roles })),
    ])
  const roles = pages.flatMap((page) => items.findLast((item) => item.href === page)!.roles!)
  return ROLES.filter((role) => roles.includes(role))
}

const at = (path: string) => new NextRequest(`http://localhost${path}`)
const text = async (answer: Promise<Response>) => (await answer).text()
const as = async <T>(role: Role, work: () => Promise<T>) => {
  state.role = role
  return work()
}

const EVENTS: Record<EventType, Record<string, unknown>> = {
  'treatment.completed': { treatmentId: 't1', patientName: 'PATIENT-MARK' },
  'appointment.no_show': { patientName: 'PATIENT-MARK', appointmentDate: '2027-01-02' },
  'inventory.below_reorder': { itemName: 'ITEM-MARK', currentStock: 0, reorderLevel: 5 },
  'lab_order.delayed': { vendorName: 'VENDOR-MARK', expectedDate: '2027-01-02' },
  'payment.received': { amount: 66001, invoiceId: 'i1' },
  'patient.created': { patientName: 'PATIENT-MARK' },
}

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  state.role = 'ADMIN'
  const job = new Request('http://localhost/api/cron/x')
  for (const run of [briefingJob, inventoryJob, recallJob, collectionsJob]) {
    expect((await run(job)).status).toBe(200)
  }
  expect((await briefing()).status).toBe(200)
  expect((await analyse(job)).status).toBe(200)
  for (const [type, payload] of Object.entries(EVENTS)) {
    await dispatchEvent({ type: type as EventType, hospitalId: 'clinic-1', payload })
  }
  // What each of them writes has to be in the store for the rest to mean anything.
  const all = JSON.stringify(store.rows)
  expect(seen(all)).toEqual(kinds)
  for (const kind of ['Morning Briefing', 'Patient Recall', 'Critical Stock', 'Tier 4']) {
    expect(all).toContain(kind)
  }
})

describe('AI insights', () => {
  it.each(ROLES)('give %s only what their menus show', async (role) => {
    const answer = await as(role, () => text(insights(at('/api/ai/insights'))))
    expect(seen(answer).filter((kind) => !MAY[role].includes(kind))).toEqual([])
    // Nobody gets the figures an insight was written from.
    expect(answer).not.toContain('"data"')
    expect(answer).not.toContain('"details"')
    // The numbers of the recall are for everyone.
    if (role !== 'ADMIN') expect(answer).toContain('1 overdue follow-up(s)')
  })

  it.each(ROLES)('give %s the same under each label', async (role) => {
    for (const label of LABELS) {
      const answer = await as(role, () => text(insights(at(`/api/ai/insights?category=${label}`))))
      expect(seen(answer).filter((kind) => !MAY[role].includes(kind))).toEqual([])
    }
  })

  it('come from each event for those who have it in their menu', async () => {
    const readers = (type: EventType) => {
      const row = store.rows.aIInsight.find((insight) => insight.data.source === type)
      return ROLES.filter((role) => mayReadInsight(row, role))
    }
    expect(readers('payment.received')).toEqual(menu('/billing', '/reports'))
    expect(readers('inventory.below_reorder')).toEqual(menu('/inventory'))
    expect(readers('lab_order.delayed')).toEqual(menu('/lab'))
    const treating = ['ADMIN', 'DOCTOR', 'RECEPTIONIST']
    expect(readers('patient.created')).toEqual(treating)
    expect(readers('appointment.no_show')).toEqual(treating)
    expect(readers('treatment.completed')).toEqual(treating)
  })

  it('are for admins when nobody can tell where they came from', () => {
    const unknown = [
      { category: 'PATIENT', title: 'Something', data: null },
      { category: 'PATIENT', title: 'Patient Recall Required', data: null },
      { category: 'PATIENT', title: 'x', data: { source: 'somewhere', details: {} } },
      { category: 'PATIENT', title: 'x', data: { source: 'toString', details: {} } },
    ]
    for (const insight of unknown) {
      expect(ROLES.filter((role) => mayReadInsight(insight, role))).toEqual(['ADMIN'])
    }
  })

  // As 3.4.1 and earlier saved them, without where they came from.
  it.each([
    ['REVENUE', 'Collections are down', { invoiceSummary: {} }, ['ADMIN']],
    ['PATIENT', 'Patient Recall Required', { invoiceSummary: {} }, ['ADMIN']],
    ['OPERATIONAL', 'Morning Briefing – 2027-01-01', { appointments: [] }, ['ADMIN']],
    ['INVENTORY', 'Critical Stock Levels', [{ name: 'Gloves' }], ['ADMIN']],
    ['INVENTORY', 'Out of Stock: Gloves', { itemName: 'Gloves' }, ['ADMIN']],
    ['PATIENT', 'Patient Recall Required', { noVisitPatients: [] }, [...ROLES]],
    ['PATIENT', 'New Patient: A B', { patientId: 'p' }, ['ADMIN', 'DOCTOR', 'RECEPTIONIST']],
    ['OPERATIONAL', 'Lab Order Delayed', { vendorName: 'V' }, ['ADMIN', 'DOCTOR', 'LAB_TECH']],
    [
      'REVENUE',
      'Large Payment Received',
      { amount: 6000 },
      ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT'],
    ],
  ])('saved before count the same: %s, %s, %j', (category, title, data, readers) => {
    expect(ROLES.filter((role) => mayReadInsight({ category, title, data }, role))).toEqual(readers)
  })

  it('are made, closed and counted by admins only', async () => {
    for (const role of ROLES.slice(1)) {
      const answers = await as(role, () =>
        Promise.all([analyse(new Request('http://localhost/')), briefing(), usage()])
      )
      expect(answers.map((answer) => answer.status)).toEqual([403, 403, 403])
    }
    expect(seen(await as('ADMIN', () => text(usage())))).toEqual([])
  })
})

describe('forecasts and analyses', () => {
  const body = { method: 'POST', body: '{"claimId":"c1"}' }
  it.each([
    // What the page with the button shows, and who has that page
    ['cash flow', () => cashFlow(at('/')), menu('/billing/reports'), 'money'],
    [
      'claim',
      () => claimAnalysis(new NextRequest('http://localhost/', body)),
      menu('/billing/insurance'),
      null,
    ],
    ['stock', () => stockForecast(at('/')), menu('/inventory'), 'stock'],
    ['segments', () => segments(at('/')), menu('/crm/segments'), 'money'],
    ['pricing', () => pricing(at('/')), menu('/settings/pricing'), null],
    // Every role has Appointments. This names the patients and how often they stayed away.
    ['no-show', () => noShowRisk(at('/')), ['ADMIN', 'DOCTOR', 'RECEPTIONIST'], 'patient'],
  ] as const)('%s: for the roles whose menu shows it', async (_name, ask, readers, kind) => {
    for (const role of ROLES) {
      const answer = await as(role, ask)
      const said = await answer.text()
      if ((readers as readonly Role[]).includes(role)) {
        expect([role, answer.status]).toEqual([role, 200])
        if (kind) expect(seen(said)).toContain(kind)
      } else {
        expect([role, answer.status]).toEqual([role, 403])
        expect(seen(said)).toEqual([])
      }
    }
  })
})

describe('notifications', () => {
  // All of them were sent to this one person, whose role has changed since.
  const inbox = (role: Role) =>
    as(role, async () => JSON.parse(await text(notices(at('/api/notifications?limit=50')))))

  beforeEach(() => {
    store.rows.notification = store.rows.notification.filter((notice) => !notice.own)
    store.rows.notification.push({
      id: 'own',
      own: true,
      hospitalId: 'clinic-1',
      userId: 'user-1',
      title: 'Welcome',
      message: 'x',
      isRead: false,
      entityType: null,
      entityId: null,
    })
  })

  it.each(ROLES)('of the nightly jobs reach %s as far as their menus do', async (role) => {
    const { notifications, unreadCount } = await inbox(role)
    const titles = notifications.map((notice: { title: string }) => notice.title).join()
    expect(titles.includes('Morning Briefing')).toBe(role === 'ADMIN')
    expect(titles.includes('Payment Collection')).toBe(
      ['ADMIN', 'RECEPTIONIST', 'ACCOUNTANT'].includes(role)
    )
    expect(titles).toContain('Weekly Patient Recall')
    expect(titles).toContain('Welcome')
    // The bell counts what can be read.
    expect(unreadCount).toBe(notifications.length)
    const after = await as(role, () =>
      readNotices(
        new NextRequest('http://localhost/', { method: 'PUT', body: '{"all":true}' })
      ).then((answer) => answer.json())
    )
    expect(after.unreadCount).toBe(notifications.length)
  })
})

describe('suggestions', () => {
  it.each(ROLES)('for %s are made from what their menus show', async (role) => {
    for (const page of ['/billing', '/inventory', '/patients', '/dashboard']) {
      const answer = await as(role, () =>
        text(suggestions(at(`/api/ai/suggestions?page=${page}&patientId=p1`)))
      )
      // The patient is the one whose page the person has open.
      const found = seen(answer.replace(/Patient\.(first|last)Name/g, ''))
      expect(found.filter((kind) => !MAY[role].includes(kind))).toEqual([])
    }
  })
})
