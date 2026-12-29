/**
 * Presentation metadata for billing records: the label, colour and icon each
 * status maps to, plus the option lists the billing screens render.
 *
 * Split out of lib/billing-utils.ts, which mixed this with money maths and
 * database access. Nothing here computes anything: it is lookup data that the
 * UI needs, so it can be imported by client components without pulling the
 * financial rules or the Prisma client into the same module.
 */

import {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  InsuranceClaimStatus,
  DiscountType,
} from '@/lib/generated/prisma/enums'

// Invoice Status Configuration
export const invoiceStatusConfig: Record<
  InvoiceStatus,
  {
    label: string
    color: string
    bgColor: string
    description: string
  }
> = {
  DRAFT: {
    label: 'Draft',
    color: 'text-muted-foreground',
    bgColor: 'bg-muted',
    description: 'Invoice is being prepared',
  },
  PENDING: {
    label: 'Pending',
    color: 'text-yellow-700',
    bgColor: 'bg-yellow-100',
    description: 'Invoice sent, awaiting payment',
  },
  PARTIALLY_PAID: {
    label: 'Partially Paid',
    color: 'text-blue-700',
    bgColor: 'bg-blue-100',
    description: 'Partial payment received',
  },
  PAID: {
    label: 'Paid',
    color: 'text-green-700',
    bgColor: 'bg-green-100',
    description: 'Full payment received',
  },
  OVERDUE: {
    label: 'Overdue',
    color: 'text-red-700',
    bgColor: 'bg-red-100',
    description: 'Payment past due date',
  },
  CANCELLED: {
    label: 'Cancelled',
    color: 'text-muted-foreground',
    bgColor: 'bg-muted',
    description: 'Invoice has been cancelled',
  },
  REFUNDED: {
    label: 'Refunded',
    color: 'text-purple-700',
    bgColor: 'bg-purple-100',
    description: 'Payment has been refunded',
  },
}

// Payment Method Configuration
export const paymentMethodConfig: Record<
  PaymentMethod,
  {
    label: string
    icon: string
    description: string
  }
> = {
  CASH: {
    label: 'Cash',
    icon: 'Banknote',
    description: 'Cash payment',
  },
  CARD: {
    label: 'Card',
    icon: 'CreditCard',
    description: 'Debit/Credit card',
  },
  UPI: {
    label: 'UPI',
    icon: 'Smartphone',
    description: 'UPI payment (GPay, PhonePe, etc.)',
  },
  BANK_TRANSFER: {
    label: 'Bank Transfer',
    icon: 'Building2',
    description: 'NEFT/RTGS/IMPS',
  },
  CHEQUE: {
    label: 'Cheque',
    icon: 'FileText',
    description: 'Cheque payment',
  },
  INSURANCE: {
    label: 'Insurance',
    icon: 'Shield',
    description: 'Insurance claim payment',
  },
  WALLET: {
    label: 'Wallet',
    icon: 'Wallet',
    description: 'Digital wallet',
  },
  ONLINE: {
    label: 'Online',
    icon: 'Globe',
    description: 'Online payment gateway',
  },
}

// Payment Status Configuration
export const paymentStatusConfig: Record<
  PaymentStatus,
  {
    label: string
    color: string
    bgColor: string
  }
> = {
  PENDING: {
    label: 'Pending',
    color: 'text-yellow-700',
    bgColor: 'bg-yellow-100',
  },
  COMPLETED: {
    label: 'Completed',
    color: 'text-green-700',
    bgColor: 'bg-green-100',
  },
  FAILED: {
    label: 'Failed',
    color: 'text-red-700',
    bgColor: 'bg-red-100',
  },
  REFUNDED: {
    label: 'Refunded',
    color: 'text-purple-700',
    bgColor: 'bg-purple-100',
  },
  CANCELLED: {
    label: 'Cancelled',
    color: 'text-muted-foreground',
    bgColor: 'bg-muted',
  },
}

// Insurance Claim Status Configuration
export const insuranceClaimStatusConfig: Record<
  InsuranceClaimStatus,
  {
    label: string
    color: string
    bgColor: string
    description: string
  }
> = {
  DRAFT: {
    label: 'Draft',
    color: 'text-muted-foreground',
    bgColor: 'bg-muted',
    description: 'Claim is being prepared',
  },
  SUBMITTED: {
    label: 'Submitted',
    color: 'text-blue-700',
    bgColor: 'bg-blue-100',
    description: 'Claim submitted to insurer',
  },
  UNDER_REVIEW: {
    label: 'Under Review',
    color: 'text-yellow-700',
    bgColor: 'bg-yellow-100',
    description: 'Insurer is reviewing the claim',
  },
  APPROVED: {
    label: 'Approved',
    color: 'text-green-700',
    bgColor: 'bg-green-100',
    description: 'Claim approved by insurer',
  },
  PARTIALLY_APPROVED: {
    label: 'Partially Approved',
    color: 'text-orange-700',
    bgColor: 'bg-orange-100',
    description: 'Claim partially approved',
  },
  REJECTED: {
    label: 'Rejected',
    color: 'text-red-700',
    bgColor: 'bg-red-100',
    description: 'Claim rejected by insurer',
  },
  SETTLED: {
    label: 'Settled',
    color: 'text-emerald-700',
    bgColor: 'bg-emerald-100',
    description: 'Payment received from insurer',
  },
}

// Discount Type Configuration
export const discountTypeConfig: Record<
  DiscountType,
  {
    label: string
    symbol: string
  }
> = {
  PERCENTAGE: {
    label: 'Percentage',
    symbol: '%',
  },
  FIXED: {
    label: 'Fixed Amount',
    symbol: '₹',
  },
}

// Payment method icons mapping for Lucide icons
export const paymentMethodIcons = {
  CASH: 'Banknote',
  CARD: 'CreditCard',
  UPI: 'Smartphone',
  BANK_TRANSFER: 'Building2',
  CHEQUE: 'FileText',
  INSURANCE: 'Shield',
  WALLET: 'Wallet',
  ONLINE: 'Globe',
} as const

// Common payment terms
export const paymentTermsOptions = [
  { value: 0, label: 'Due on Receipt' },
  { value: 7, label: 'Net 7 Days' },
  { value: 15, label: 'Net 15 Days' },
  { value: 30, label: 'Net 30 Days' },
  { value: 45, label: 'Net 45 Days' },
  { value: 60, label: 'Net 60 Days' },
]
