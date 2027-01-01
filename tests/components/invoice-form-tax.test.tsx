// @ts-nocheck
// The tax the invoice form shows is the tax the API will put on the invoice.
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'

import { InvoiceEditor } from '@/components/billing/invoice-editor'
import { ClinicLocaleProvider } from '@/components/i18n/clinic-locale-provider'

// A draft of one 1000 item, opened in a clinic with these settings.
async function openDraft(clinic, patientState: string | null = null) {
  const draft = {
    id: 'inv1',
    invoiceNo: 'INV-0007',
    status: 'DRAFT',
    patient: {
      id: 'p1',
      patientId: 'PAT001',
      firstName: 'Rahul',
      lastName: 'Sharma',
      phone: '9876543301',
      email: null,
      state: patientState,
    },
    createdAt: '2026-11-01T00:00:00.000Z',
    dueDate: null,
    discountType: 'FIXED',
    discountValue: '0',
    items: [{ id: 'it1', description: 'Scaling', quantity: 1, unitPrice: '1000', taxable: true }],
  }
  global.fetch = vi.fn(async (url: string) => ({
    ok: true,
    json: async () => (url === '/api/invoices/inv1' ? draft : { treatments: [], patients: [] }),
  }))
  render(
    <ClinicLocaleProvider {...clinic}>
      <InvoiceEditor invoiceId="inv1" />
    </ClinicLocaleProvider>
  )
  await screen.findByText('Edit Invoice INV-0007')
}

const total = () => screen.getByText('Total').nextElementSibling.textContent

describe('InvoiceEditor tax', () => {
  it('shows VAT for a clinic in Germany', async () => {
    await openDraft({ currency: 'EUR', country: 'DE' })
    expect(await screen.findByText('VAT (19%)')).toBeInTheDocument()
    expect(screen.queryByText(/CGST|SGST/)).not.toBeInTheDocument()
    expect(total()).toContain('1,190.00')
  })

  it('adds no GST for a clinic in the US', async () => {
    await openDraft({ currency: 'USD', country: 'US' })
    expect(await screen.findByText('Sales Tax (0%)')).toBeInTheDocument()
    expect(total()).toContain('1,000.00')
  })

  it('shows IGST for a patient in another state', async () => {
    await openDraft({ currency: 'INR', country: 'IN', region: 'Karnataka' }, 'Kerala')
    expect(await screen.findByText('IGST (18%)')).toBeInTheDocument()
    expect(total()).toContain('1,180.00')
  })

  it('keeps CGST and SGST for a patient in the same state', async () => {
    await openDraft({ currency: 'INR', country: 'IN', region: 'Karnataka' }, 'Karnataka')
    expect(await screen.findByText('CGST (9%)')).toBeInTheDocument()
    expect(screen.getByText('SGST (9%)')).toBeInTheDocument()
    expect(total()).toContain('1,180.00')
  })
})
