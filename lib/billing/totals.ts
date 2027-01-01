/**
 * The billing arithmetic: GST/discount/tax-component maths, invoice totals and
 * the due-date helpers derived from them.
 *
 * Split out of lib/billing-utils.ts. These are the rules the business actually
 * depends on, so they live on their own and take every input as an argument;
 * no database, no React, no formatting.
 */

import { DiscountType, InvoiceStatus } from '@/lib/generated/prisma/enums'
import { getTaxProvider, type TaxComponent } from '@/lib/tax'

// GST Configuration (Indian Tax)
export const gstConfig = {
  cgstRate: 9, // Central GST
  sgstRate: 9, // State GST
  igstRate: 18, // Integrated GST (for inter-state)
  defaultTaxable: true,
}

// Calculate GST breakdown
export function calculateGST(
  subtotal: number,
  cgstRate: number = gstConfig.cgstRate,
  sgstRate: number = gstConfig.sgstRate
): {
  subtotal: number
  cgstAmount: number
  sgstAmount: number
  totalTax: number
  grandTotal: number
} {
  const cgstAmount = (subtotal * cgstRate) / 100
  const sgstAmount = (subtotal * sgstRate) / 100
  const totalTax = cgstAmount + sgstAmount
  const grandTotal = subtotal + totalTax

  return {
    subtotal: Math.round(subtotal * 100) / 100,
    cgstAmount: Math.round(cgstAmount * 100) / 100,
    sgstAmount: Math.round(sgstAmount * 100) / 100,
    totalTax: Math.round(totalTax * 100) / 100,
    grandTotal: Math.round(grandTotal * 100) / 100,
  }
}

// Calculate discount
export function calculateDiscount(
  subtotal: number,
  discountType: DiscountType,
  discountValue: number
): {
  discountAmount: number
  afterDiscount: number
} {
  let discountAmount: number

  if (discountType === 'PERCENTAGE') {
    discountAmount = (subtotal * discountValue) / 100
  } else {
    discountAmount = discountValue
  }

  // Ensure discount doesn't exceed subtotal
  discountAmount = Math.min(discountAmount, subtotal)

  return {
    discountAmount: Math.round(discountAmount * 100) / 100,
    afterDiscount: Math.round((subtotal - discountAmount) * 100) / 100,
  }
}

// Optional tax context: which country's provider to use and, for India, where
// the supply is consumed (patient region) versus the clinic's own region, which
// decides the intra-state (CGST+SGST) vs inter-state (IGST) split. Omitted, it
// behaves exactly as before: India GST, intra-state, CGST+SGST at cgstRate/sgstRate.
export interface InvoiceTaxContext {
  country?: string
  placeOfSupply?: string
  clinicRegion?: string
  igstRate?: number
}

// Calculate invoice totals
export function calculateInvoiceTotals(
  items: Array<{ quantity: number; unitPrice: number; taxable: boolean }>,
  discountType: DiscountType = 'FIXED',
  discountValue: number = 0,
  cgstRate: number = gstConfig.cgstRate,
  sgstRate: number = gstConfig.sgstRate,
  taxContext?: InvoiceTaxContext
): {
  subtotal: number
  discountAmount: number
  taxableAmount: number
  nonTaxableAmount: number
  cgstAmount: number
  sgstAmount: number
  totalTax: number
  totalAmount: number
  taxComponents: TaxComponent[]
  taxAmount: number
} {
  // Calculate subtotals
  let taxableSubtotal = 0
  let nonTaxableSubtotal = 0

  items.forEach((item) => {
    const itemTotal = item.quantity * item.unitPrice
    if (item.taxable) {
      taxableSubtotal += itemTotal
    } else {
      nonTaxableSubtotal += itemTotal
    }
  })

  const subtotal = taxableSubtotal + nonTaxableSubtotal

  // Apply discount proportionally
  const { discountAmount } = calculateDiscount(subtotal, discountType, discountValue)

  // Proportional discount for taxable amount
  const taxableDiscountRatio = subtotal > 0 ? taxableSubtotal / subtotal : 0
  const taxableDiscount = discountAmount * taxableDiscountRatio
  const taxableAmount = taxableSubtotal - taxableDiscount
  const nonTaxableAmount = nonTaxableSubtotal - (discountAmount - taxableDiscount)

  // Compute tax on the taxable amount via the country's provider. With no
  // context this resolves to India GST intra-state (CGST+SGST), identical to
  // the previous inline maths.
  const provider = getTaxProvider(taxContext?.country)
  const taxResult = provider.calculate(taxableAmount, {
    placeOfSupply: taxContext?.placeOfSupply,
    clinicRegion: taxContext?.clinicRegion,
    rates: { cgstRate, sgstRate, igstRate: taxContext?.igstRate },
  })

  // Legacy CGST/SGST columns, derived from the component list so existing GST
  // invoices stay byte-identical (0 for IGST/VAT/sales-tax breakdowns).
  const cgstAmount = taxResult.components.find((c) => c.code === 'CGST')?.amount ?? 0
  const sgstAmount = taxResult.components.find((c) => c.code === 'SGST')?.amount ?? 0
  const totalTax = taxResult.totalTax

  const totalAmount = taxableAmount + nonTaxableAmount + totalTax

  return {
    subtotal: Math.round(subtotal * 100) / 100,
    discountAmount: Math.round(discountAmount * 100) / 100,
    taxableAmount: Math.round(taxableAmount * 100) / 100,
    nonTaxableAmount: Math.round(nonTaxableAmount * 100) / 100,
    cgstAmount,
    sgstAmount,
    totalTax,
    totalAmount: Math.round(totalAmount * 100) / 100,
    taxComponents: taxResult.components,
    taxAmount: taxResult.totalTax,
  }
}

// Calculate balance amount
export function calculateBalance(totalAmount: number, paidAmount: number): number {
  return Math.round((totalAmount - paidAmount) * 100) / 100
}

// Check if invoice is overdue
export function isInvoiceOverdue(dueDate: Date | string | null, status: InvoiceStatus): boolean {
  if (!dueDate) return false
  if (status === 'PAID' || status === 'CANCELLED' || status === 'REFUNDED') {
    return false
  }

  const due = typeof dueDate === 'string' ? new Date(dueDate) : dueDate
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  due.setHours(0, 0, 0, 0)

  return due < today
}

// Get days until due / days overdue
export function getDueDays(dueDate: Date | string | null): {
  days: number
  isOverdue: boolean
  label: string
} {
  if (!dueDate) return { days: 0, isOverdue: false, label: 'No due date' }

  const due = typeof dueDate === 'string' ? new Date(dueDate) : dueDate
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  due.setHours(0, 0, 0, 0)

  const diffTime = due.getTime() - today.getTime()
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24))

  if (diffDays < 0) {
    return {
      days: Math.abs(diffDays),
      isOverdue: true,
      label: `${Math.abs(diffDays)} days overdue`,
    }
  } else if (diffDays === 0) {
    return { days: 0, isOverdue: false, label: 'Due today' }
  } else {
    return {
      days: diffDays,
      isOverdue: false,
      label: `Due in ${diffDays} days`,
    }
  }
}

// Calculate due date from invoice date
export function calculateDueDate(invoiceDate: Date, paymentTermDays: number): Date {
  const dueDate = new Date(invoiceDate)
  dueDate.setDate(dueDate.getDate() + paymentTermDays)
  return dueDate
}
