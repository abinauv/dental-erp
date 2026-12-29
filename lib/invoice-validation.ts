import type { DiscountType, InvoiceStatus } from '@/lib/generated/prisma/enums'

export interface ValidInvoiceItem {
  treatmentId: string | null
  description: string
  quantity: number
  unitPrice: number
  taxable: boolean
}

export const INVOICE_ITEM_ERROR =
  'Invalid item data. Description, quantity (>0), and unit price (>=0) are required'

export const CLIENT_SETTABLE_INVOICE_STATUSES = ['DRAFT', 'PENDING'] as const
export type ClientSettableInvoiceStatus = (typeof CLIENT_SETTABLE_INVOICE_STATUSES)[number]

export const ALL_INVOICE_STATUSES: readonly InvoiceStatus[] = [
  'DRAFT',
  'PENDING',
  'PARTIALLY_PAID',
  'PAID',
  'OVERDUE',
  'CANCELLED',
  'REFUNDED',
]

const DISCOUNT_TYPES: readonly DiscountType[] = ['FIXED', 'PERCENTAGE']

const round2 = (value: number) => Math.round(value * 100) / 100

type ValidationFailure = { ok: false; error: string }

/**
 * Validate and normalize invoice line items. Rejects missing descriptions,
 * non-numeric/negative amounts, and non-positive quantities before any total
 * is calculated.
 */
export function validateInvoiceItems(
  items: unknown
): { ok: true; items: ValidInvoiceItem[]; subtotal: number } | ValidationFailure {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: 'At least one item is required' }
  }

  const validated: ValidInvoiceItem[] = []
  let subtotal = 0

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: INVOICE_ITEM_ERROR }
    }
    const item = raw as Record<string, unknown>
    const description = typeof item.description === 'string' ? item.description.trim() : ''
    const quantity = item.quantity
    const unitPrice = item.unitPrice

    if (
      !description ||
      typeof quantity !== 'number' ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      typeof unitPrice !== 'number' ||
      !Number.isFinite(unitPrice) ||
      unitPrice < 0
    ) {
      return { ok: false, error: INVOICE_ITEM_ERROR }
    }

    const treatmentId =
      typeof item.treatmentId === 'string' && item.treatmentId.length > 0
        ? item.treatmentId
        : null

    validated.push({
      treatmentId,
      description,
      quantity,
      unitPrice,
      taxable: item.taxable !== false,
    })
    subtotal += quantity * unitPrice
  }

  return { ok: true, items: validated, subtotal: round2(subtotal) }
}

/**
 * Validate a manual discount before it is applied server-side. Negative/NaN
 * values, percentages above 100, fixed discounts larger than the subtotal, and
 * unknown discount types are rejected rather than silently clamped.
 */
export function validateDiscount(
  discountTypeRaw: unknown,
  discountValueRaw: unknown,
  subtotal: number
): { ok: true; discountType: DiscountType; discountValue: number } | ValidationFailure {
  const discountType = (discountTypeRaw ?? 'FIXED') as DiscountType
  if (!DISCOUNT_TYPES.includes(discountType)) {
    return { ok: false, error: 'Invalid discount type' }
  }

  const discountValue =
    discountValueRaw === undefined || discountValueRaw === null ? 0 : discountValueRaw
  if (typeof discountValue !== 'number' || !Number.isFinite(discountValue) || discountValue < 0) {
    return { ok: false, error: 'Invalid discount value' }
  }
  if (discountType === 'PERCENTAGE' && discountValue > 100) {
    return { ok: false, error: 'Percentage discount cannot exceed 100%' }
  }
  if (discountType === 'FIXED' && discountValue > subtotal) {
    return { ok: false, error: 'Discount cannot exceed subtotal' }
  }

  return { ok: true, discountType, discountValue: round2(discountValue) }
}

/**
 * New invoices may only start as DRAFT or PENDING. Paid/partially-paid/overdue
 * statuses are derived from verified payments, never supplied by the client.
 */
export function validateInitialInvoiceStatus(
  statusRaw: unknown
): { ok: true; status: ClientSettableInvoiceStatus } | ValidationFailure {
  if (statusRaw === undefined || statusRaw === null) {
    return { ok: true, status: 'DRAFT' }
  }
  if (
    typeof statusRaw === 'string' &&
    (CLIENT_SETTABLE_INVOICE_STATUSES as readonly string[]).includes(statusRaw)
  ) {
    return { ok: true, status: statusRaw as ClientSettableInvoiceStatus }
  }
  return { ok: false, error: 'Invalid invoice status' }
}

export function isInvoiceStatus(value: unknown): value is InvoiceStatus {
  return typeof value === 'string' && (ALL_INVOICE_STATUSES as readonly string[]).includes(value)
}
