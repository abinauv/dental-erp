/**
 * An id in a request names a row of this clinic (and, where there is one, of
 * this patient or item). Anything else is "not found", and nothing is written.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(async () => {
    const user = { id: 'u1', role: 'ADMIN' }
    return { error: null, hospitalId: 'clinic-1', user, session: { user } }
  }),
}))

// What this clinic has. Every other id belongs to somebody else. A lookup that
// forgets the clinic finds rows it shouldn't, and the test fails.
const db = vi.hoisted(() => ({ writes: [] as string[] }))
vi.mock('@/lib/prisma', async () => {
  const { Prisma } = await import('@/lib/generated/prisma/client')
  const READS = ['findFirst', 'findUnique', 'findMany', 'count', 'aggregate', 'groupBy']
  const ids = (id: any): string[] => (typeof id === 'string' ? [id] : (id?.in ?? []))
  const table = (name: string) =>
    new Proxy({} as Record<string, unknown>, {
      get: (_, method: string) => async (args: any) => {
        if (!READS.includes(method)) {
          db.writes.push(`${name}.${method}`)
          return {}
        }
        const where = args?.where ?? {}
        const scoped = where.hospitalId === 'clinic-1' || where.itemId === 'own-item'
        const found = ids(where.id)
          .filter((id) => id.startsWith('own-') || !scoped)
          .map((id) => ({
            id,
            hospitalId: 'clinic-1',
            patientId: 'own-patient',
            status: 'CREATED',
            items: [],
            payments: [],
            paidAmount: new Prisma.Decimal(0),
            discountValue: new Prisma.Decimal(0),
            cgstRate: new Prisma.Decimal(0),
            sgstRate: new Prisma.Decimal(0),
            currentStock: 5,
          }))
        if (method === 'count') return found.length
        if (method === 'findMany') return found
        return found[0] ?? (name === 'staff' && where.userId ? { id: 'own-staff' } : null)
      },
    })
  const prisma: any = new Proxy(
    {},
    {
      get: (_, name: string) =>
        name === 'then'
          ? undefined
          : name === '$transaction'
            ? async (work: any) => work(prisma)
            : name === '$queryRaw'
              ? async () => []
              : table(name),
    }
  )
  return { default: prisma, prisma }
})
vi.mock('@/lib/services/email.service', () => ({
  emailService: {
    sendEmail: async () => db.writes.push('email'),
    sendWithTemplate: async () => db.writes.push('email'),
  },
}))
vi.mock('@/lib/services/sms.service', () => ({
  smsService: {
    sendSMS: async () => db.writes.push('sms'),
    sendBulkSMS: async () => {
      db.writes.push('sms')
      return []
    },
  },
}))

type Case = [
  name: string,
  load: () => Promise<Record<string, unknown>>,
  method: string,
  body: Record<string, unknown>,
  foreign: Record<string, unknown>,
]

const labOrder = {
  patientId: 'own-patient',
  labVendorId: 'own-vendor',
  workType: 'CROWN',
  orderDate: '2027-01-01',
  estimatedCost: 1,
}
const item = { sku: 'A', name: 'Gloves', unit: 'box', purchasePrice: 1, currentStock: 0 }
const movement = {
  type: 'ADJUSTMENT_IN',
  itemId: 'own-item',
  quantity: 1,
  transactionDate: '2027-01-01',
}
const email = { to: 'a@b.co', subject: 'Hello', body: 'Text', patientId: 'own-patient' }
const sms = { phone: '9876543210', message: 'Text', patientId: 'own-patient' }
const policy = {
  providerId: 'own-insurer',
  policyNumber: '1',
  memberId: '1',
  subscriberName: 'A',
  effectiveDate: '2027-01-01',
}
const invoice = {
  patientId: 'own-patient',
  items: [{ description: 'X', quantity: 1, unitPrice: 1, treatmentId: 'own-t' }],
}
const foreignLine = { items: [...invoice.items, { ...invoice.items[0], treatmentId: 'x' }] }
const medicine = { medicationName: 'X', dosage: '1', frequency: '1', duration: '1' }

const cases: Case[] = [
  [
    'lab order, patient',
    () => import('@/app/api/lab-orders/[id]/route'),
    'PUT',
    labOrder,
    { patientId: 'x' },
  ],
  [
    'lab order, vendor',
    () => import('@/app/api/lab-orders/[id]/route'),
    'PUT',
    labOrder,
    { labVendorId: 'x' },
  ],
  [
    'appointment, doctor',
    () => import('@/app/api/appointments/[id]/route'),
    'PUT',
    { doctorId: 'own-doctor' },
    { doctorId: 'x' },
  ],
  [
    'new item, category',
    () => import('@/app/api/inventory/items/route'),
    'POST',
    { ...item, categoryId: 'own-c' },
    { categoryId: 'x' },
  ],
  [
    'new item, supplier',
    () => import('@/app/api/inventory/items/route'),
    'POST',
    item,
    { preferredSupplierId: 'x' },
  ],
  [
    'item, category',
    () => import('@/app/api/inventory/items/[id]/route'),
    'PUT',
    { categoryId: 'own-c' },
    { categoryId: 'x' },
  ],
  [
    'item, supplier',
    () => import('@/app/api/inventory/items/[id]/route'),
    'PUT',
    { preferredSupplierId: 'own-s' },
    { preferredSupplierId: 'x' },
  ],
  [
    'stock movement, batch',
    () => import('@/app/api/inventory/transactions/route'),
    'POST',
    { ...movement, batchId: 'own-batch' },
    { batchId: 'x' },
  ],
  [
    'stock movement, supplier',
    () => import('@/app/api/inventory/transactions/route'),
    'POST',
    { ...movement, supplierId: 'own-s' },
    { supplierId: 'x' },
  ],
  [
    'treatment plan, procedure',
    () => import('@/app/api/treatment-plans/[id]/route'),
    'PUT',
    { items: [{ procedureId: 'own-proc' }] },
    { items: [{ procedureId: 'own-proc' }, { procedureId: 'x' }] },
  ],
  [
    'prescription, medicine',
    () => import('@/app/api/prescriptions/route'),
    'POST',
    { patientId: 'own-patient', medications: [{ ...medicine, medicationId: 'own-med' }, medicine] },
    { medications: [{ ...medicine, medicationId: 'x' }] },
  ],
  [
    'new invoice, treatment',
    () => import('@/app/api/invoices/route'),
    'POST',
    invoice,
    foreignLine,
  ],
  [
    'invoice, treatment',
    () => import('@/app/api/invoices/[id]/route'),
    'PUT',
    invoice,
    foreignLine,
  ],
  [
    'patient insurance, insurer',
    () => import('@/app/api/patients/[id]/insurance/route'),
    'POST',
    policy,
    { providerId: 'x' },
  ],
  [
    'document, treatment',
    () => import('@/app/api/patients/[id]/documents/[documentId]/route'),
    'PATCH',
    { treatmentId: 'own-t' },
    { treatmentId: 'x' },
  ],
  [
    'waitlist, doctor',
    () => import('@/app/api/appointments/waitlist/route'),
    'POST',
    { patientId: 'own-patient', doctorId: 'own-doctor' },
    { doctorId: 'x' },
  ],
  [
    'waitlist, procedure',
    () => import('@/app/api/appointments/waitlist/route'),
    'POST',
    { patientId: 'own-patient', procedureId: 'own-proc' },
    { procedureId: 'x' },
  ],
  [
    'email, patient',
    () => import('@/app/api/communications/email/route'),
    'POST',
    email,
    { patientId: 'x' },
  ],
  [
    'email, template',
    () => import('@/app/api/communications/email/route'),
    'POST',
    { ...email, templateId: 'own-tpl', variables: {} },
    { templateId: 'x' },
  ],
  [
    'SMS, patient',
    () => import('@/app/api/communications/sms/route'),
    'POST',
    sms,
    { patientId: 'x' },
  ],
  [
    'SMS, template',
    () => import('@/app/api/communications/sms/route'),
    'POST',
    { ...sms, templateId: 'own-tpl' },
    { templateId: 'x' },
  ],
  [
    'bulk SMS, patient',
    () => import('@/app/api/communications/sms/bulk/route'),
    'POST',
    { recipients: [{ ...sms }] },
    { recipients: [{ ...sms }, { ...sms, patientId: 'x' }] },
  ],
]

describe('ids in a request belong to the clinic', () => {
  beforeEach(() => {
    db.writes = []
  })

  it.each(cases)('%s', async (_name, load, method, body, foreign) => {
    const handler = (await load())[method] as (req: unknown, ctx: unknown) => Promise<Response>
    const send = (data: unknown) =>
      handler(new NextRequest('http://localhost/api/x', { method, body: JSON.stringify(data) }), {
        params: Promise.resolve({ id: 'own-row', documentId: 'own-doc' }),
      })

    const refused = await send({ ...body, ...foreign })
    expect(refused.status).toBe(404)
    expect(db.writes).toEqual([])

    const accepted = await send(body)
    expect(accepted.status).toBeLessThan(300)
    expect(db.writes.length).toBeGreaterThan(0)
  })
})
