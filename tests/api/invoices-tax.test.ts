// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(),
}))

import { POST as createInvoice } from '@/app/api/invoices/route'
import { PUT as updateInvoice } from '@/app/api/invoices/[id]/route'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'

function postReq(body: unknown) {
  return new NextRequest('http://localhost/api/invoices', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
}

function putReq(body: unknown) {
  return new NextRequest('http://localhost/api/invoices/inv-1', {
    method: 'PUT',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
}

const params = { params: Promise.resolve({ id: 'inv-1' }) }

const existingDraftInvoice = {
  id: 'inv-1',
  hospitalId: 'hospital-1',
  status: 'DRAFT',
  discountType: 'FIXED',
  discountValue: 0,
  cgstRate: 9,
  sgstRate: 9,
  paidAmount: 0,
  patient: { state: null },
  payments: [],
}

describe('invoice server-side tax, discount and status validation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(requireAuthAndRole as any).mockResolvedValue({
      error: null,
      hospitalId: 'hospital-1',
      session: { user: { id: 'user-1', role: 'ACCOUNTANT', hospitalId: 'hospital-1' } },
    })
    ;(prisma.hospital.findUnique as any).mockResolvedValue({ country: 'IN', state: 'Tamil Nadu' })
    ;(prisma.patient.findUnique as any).mockResolvedValue({
      id: 'patient-1',
      hospitalId: 'hospital-1',
      state: null,
    })
    ;(prisma.invoice.findFirst as any).mockResolvedValue(null)
    ;(prisma.invoice.create as any).mockResolvedValue({ id: 'inv-1' })
  })

  it('ignores client-supplied cgstRate/sgstRate and stores config-derived tax', async () => {
    const res = await createInvoice(
      postReq({
        patientId: 'patient-1',
        items: [{ description: 'Root Canal', quantity: 1, unitPrice: 1000 }],
        cgstRate: 0,
        sgstRate: 0,
      })
    )

    expect(res.status).toBe(201)
    expect(prisma.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          cgstRate: 9,
          sgstRate: 9,
          cgstAmount: 90,
          sgstAmount: 90,
          taxAmount: 180,
          totalAmount: 1180,
          balanceAmount: 1180,
        }),
      })
    )
  })

  it('rejects an invalid or payment-derived initial status', async () => {
    for (const status of ['PAID', 'REFUNDED', 'HACKED']) {
      const res = await createInvoice(
        postReq({
          patientId: 'patient-1',
          items: [{ description: 'Service', quantity: 1, unitPrice: 1000 }],
          status,
        })
      )
      expect(res.status).toBe(400)
      expect((await res.json()).error).toContain('Invalid invoice status')
    }
    expect(prisma.invoice.create).not.toHaveBeenCalled()
  })

  it('allows the legitimate DRAFT/PENDING initial statuses', async () => {
    for (const status of ['DRAFT', 'PENDING']) {
      ;(prisma.invoice.create as any).mockClear()
      const res = await createInvoice(
        postReq({
          patientId: 'patient-1',
          items: [{ description: 'Service', quantity: 1, unitPrice: 1000 }],
          status,
        })
      )
      expect(res.status).toBe(201)
      expect(prisma.invoice.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status }) })
      )
    }
  })

  it('rejects a fixed discount larger than the subtotal', async () => {
    const res = await createInvoice(
      postReq({
        patientId: 'patient-1',
        items: [{ description: 'Service', quantity: 1, unitPrice: 1000 }],
        discountType: 'FIXED',
        discountValue: 1500,
      })
    )

    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('Discount cannot exceed subtotal')
    expect(prisma.invoice.create).not.toHaveBeenCalled()
  })

  it('rejects percentage discounts above 100 and negative discounts', async () => {
    const over = await createInvoice(
      postReq({
        patientId: 'patient-1',
        items: [{ description: 'Service', quantity: 1, unitPrice: 1000 }],
        discountType: 'PERCENTAGE',
        discountValue: 150,
      })
    )
    expect(over.status).toBe(400)

    const negative = await createInvoice(
      postReq({
        patientId: 'patient-1',
        items: [{ description: 'Service', quantity: 1, unitPrice: 1000 }],
        discountType: 'FIXED',
        discountValue: -10,
      })
    )
    expect(negative.status).toBe(400)
    expect(prisma.invoice.create).not.toHaveBeenCalled()
  })

  it('rejects non-numeric or negative item values', async () => {
    const res = await createInvoice(
      postReq({
        patientId: 'patient-1',
        items: [{ description: 'Service', quantity: 1, unitPrice: -1 }],
      })
    )
    expect(res.status).toBe(400)
    expect(prisma.invoice.create).not.toHaveBeenCalled()
  })

  it('ignores client rates on PUT and recalculates from server config', async () => {
    ;(prisma.invoice.findUnique as any).mockResolvedValue(existingDraftInvoice)
    ;(prisma.invoice.update as any).mockResolvedValue({ id: 'inv-1' })

    const res = await updateInvoice(
      putReq({
        items: [{ description: 'Service', quantity: 1, unitPrice: 1000 }],
        cgstRate: 0,
        sgstRate: 0,
      }),
      params
    )

    expect(res.status).toBe(200)
    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          cgstRate: 9,
          sgstRate: 9,
          cgstAmount: 90,
          sgstAmount: 90,
          totalAmount: 1180,
        }),
      })
    )
  })

  it('rejects client-driven PAID/PARTIALLY_PAID transitions on PUT', async () => {
    ;(prisma.invoice.findUnique as any).mockResolvedValue(existingDraftInvoice)

    for (const status of ['PAID', 'PARTIALLY_PAID', 'OVERDUE', 'REFUNDED']) {
      const res = await updateInvoice(putReq({ status }), params)
      expect(res.status).toBe(400)
    }
    expect(prisma.invoice.update).not.toHaveBeenCalled()
  })

  it('rejects discount larger than subtotal on PUT', async () => {
    ;(prisma.invoice.findUnique as any).mockResolvedValue(existingDraftInvoice)

    const res = await updateInvoice(
      putReq({
        items: [{ description: 'Service', quantity: 1, unitPrice: 1000 }],
        discountType: 'FIXED',
        discountValue: 5000,
      }),
      params
    )

    expect(res.status).toBe(400)
    expect(prisma.invoice.update).not.toHaveBeenCalled()
    expect(prisma.invoiceItem.createMany).not.toHaveBeenCalled()
  })

  it('allows notes-only updates and safe status transitions', async () => {
    ;(prisma.invoice.findUnique as any).mockResolvedValue(existingDraftInvoice)
    ;(prisma.invoice.update as any).mockResolvedValue({ id: 'inv-1' })

    const notesRes = await updateInvoice(putReq({ notes: 'updated note' }), params)
    expect(notesRes.status).toBe(200)

    const pendingRes = await updateInvoice(putReq({ status: 'PENDING' }), params)
    expect(pendingRes.status).toBe(200)
    expect(prisma.invoice.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PENDING' }),
      })
    )
  })
})
