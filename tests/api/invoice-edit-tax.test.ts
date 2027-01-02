// @ts-nocheck
// The tax on a draft invoice saved again through PUT /api/invoices/[id].
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { Prisma } from '@/lib/generated/prisma/client'

vi.mock('@/lib/prisma', () => {
  const prisma = {
    $transaction: (work) => work(prisma),
    $queryRaw: vi.fn(),
    invoice: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    hospital: { findUnique: vi.fn() },
    invoiceItem: { deleteMany: vi.fn(), createMany: vi.fn() },
  }
  return { prisma }
})

vi.mock('@/lib/api-helpers', () => ({ requireAuthAndRole: vi.fn() }))

import { PUT } from '@/app/api/invoices/[id]/route'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'

// Saves a draft of one 1000 item for a patient in `patientState`, for a clinic
// in Karnataka, and returns what is written to the invoice.
async function saveDraft(patientState: string) {
  const draft = {
    id: 'inv1',
    status: 'DRAFT',
    // As Prisma returns them.
    cgstRate: new Prisma.Decimal('9.00'),
    sgstRate: new Prisma.Decimal('9.00'),
    discountType: 'FIXED',
    discountValue: new Prisma.Decimal(0),
    paidAmount: new Prisma.Decimal(0),
    payments: [],
    patient: { state: patientState },
  }
  vi.mocked(prisma.invoice.findUnique).mockResolvedValue(draft)
  vi.mocked(prisma.invoice.findFirst).mockResolvedValue(draft)
  const response = await PUT(
    new NextRequest('http://localhost:3000/api/invoices/inv1', {
      method: 'PUT',
      body: JSON.stringify({
        items: [{ description: 'Scaling', quantity: 1, unitPrice: 1000, taxable: true }],
      }),
    }),
    { params: Promise.resolve({ id: 'inv1' }) }
  )
  expect(response.status).toBe(200)
  return vi.mocked(prisma.invoice.update).mock.calls[0][0].data
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAuthAndRole).mockResolvedValue({
    error: null,
    hospitalId: 'h1',
    session: { user: { id: 'u1', role: 'ADMIN' } },
  })
  vi.mocked(prisma.hospital.findUnique).mockResolvedValue({ country: 'IN', state: 'Karnataka' })
  vi.mocked(prisma.invoice.update).mockResolvedValue({ id: 'inv1' })
})

describe('PUT /api/invoices/[id] tax', () => {
  it('charges 18% IGST for a patient in another state', async () => {
    const data = await saveDraft('Kerala')
    expect(data.taxComponents).toEqual([{ code: 'IGST', label: 'IGST', rate: 18, amount: 180 }])
    expect(data.totalAmount).toBe(1180)
  })

  it('charges 9% CGST and 9% SGST for a patient in the same state', async () => {
    const data = await saveDraft('Karnataka')
    expect(data.taxComponents).toEqual([
      { code: 'CGST', label: 'CGST', rate: 9, amount: 90 },
      { code: 'SGST', label: 'SGST', rate: 9, amount: 90 },
    ])
    expect(data.totalAmount).toBe(1180)
  })
})
