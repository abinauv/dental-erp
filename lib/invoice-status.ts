import type { InvoiceStatus, Prisma } from '@/lib/generated/prisma/client'

/** An invoice that has been issued and is still open: what can be paid. */
export const PAYABLE: InvoiceStatus[] = ['PENDING', 'PARTIALLY_PAID', 'OVERDUE']

export function isPayable(status: InvoiceStatus | string): boolean {
  return (PAYABLE as string[]).includes(status)
}

/**
 * The invoices a patient sees: the ones the clinic has issued. A draft is the
 * clinic's own. A cancelled one may have been a draft until then, and nothing in
 * it says so, so it is shown only when the patient has paid something on it.
 */
export const SEEN_BY_PATIENT: Prisma.InvoiceWhereInput = {
  OR: [
    { status: { in: ['PENDING', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'REFUNDED'] } },
    {
      status: 'CANCELLED',
      payments: { some: { status: { in: ['COMPLETED', 'REFUNDED'] } } },
    },
  ],
}
