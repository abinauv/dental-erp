/**
 * Document numbers for invoices, payments and insurance claims, e.g.
 * INV-202612-0001.
 *
 * Three functions here used to be three copies of the same body that differed
 * only in the model, the column and the prefix, and each took `prisma: any`:
 * no interface, no type checking, and no way to test a month boundary without
 * a database. There is one implementation now, and it depends on the single
 * capability it needs (find the newest number for a prefix) rather than on the
 * whole client, so a test can pass a fake delegate.
 */

/**
 * The one thing these generators need from a Prisma model delegate.
 *
 * `args` is `any` on purpose: it is the boundary with Prisma's generated
 * argument types, and narrowing it here would force every caller to cast. The
 * result is `unknown` because each model exposes a different column name; the
 * caller of {@link nextDocumentNumber} names the column and this module checks
 * the value it gets back before using it.
 */
export interface DocumentNumberDelegate {
  findFirst(args: any): Promise<unknown>
}

export interface DocumentNumberSource {
  /** Prisma model delegate, e.g. `prisma.invoice`. */
  delegate: DocumentNumberDelegate
  /** Column holding the number, e.g. `invoiceNo`. */
  field: string
  /** Number prefix, e.g. `INV`. */
  prefix: string
  /** Clock override, so the monthly rollover can be tested. */
  now?: Date
}

/**
 * The next number in this month's sequence for the given prefix, e.g.
 * `INV-202612-0007`.
 *
 * Reads the highest existing number for the month and increments it. Kept
 * byte-for-byte compatible with the previous per-model implementations,
 * including the four-digit padding and the `0001` seed.
 */
export async function nextDocumentNumber({
  delegate,
  field,
  prefix,
  now = new Date(),
}: DocumentNumberSource): Promise<string> {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const datePrefix = `${prefix}-${year}${month}-`

  const last = await delegate.findFirst({
    where: {
      [field]: {
        startsWith: datePrefix,
      },
    },
    orderBy: {
      [field]: 'desc',
    },
    select: {
      [field]: true,
    },
  })

  const lastNumber = readNumber(last, field)
  if (lastNumber === null) return `${datePrefix}0001`
  return `${datePrefix}${String(lastNumber + 1).padStart(4, '0')}`
}

/** Pull the trailing sequence number out of a row, or null when there is none. */
function readNumber(row: unknown, field: string): number | null {
  if (!row || typeof row !== 'object') return null
  const value = (row as Record<string, unknown>)[field]
  if (typeof value !== 'string') return null
  const parsed = parseInt(value.slice(-4))
  return Number.isNaN(parsed) ? null : parsed
}

/** Generate Invoice Number */
export async function generateInvoiceNo(
  prisma: { invoice: DocumentNumberDelegate },
  prefix: string = 'INV'
): Promise<string> {
  return nextDocumentNumber({ delegate: prisma.invoice, field: 'invoiceNo', prefix })
}

/** Generate Payment Number */
export async function generatePaymentNo(
  prisma: { payment: DocumentNumberDelegate },
  prefix: string = 'PAY'
): Promise<string> {
  return nextDocumentNumber({ delegate: prisma.payment, field: 'paymentNo', prefix })
}

/** Generate Insurance Claim Number */
export async function generateClaimNo(
  prisma: { insuranceClaim: DocumentNumberDelegate },
  prefix: string = 'CLM'
): Promise<string> {
  return nextDocumentNumber({ delegate: prisma.insuranceClaim, field: 'claimNumber', prefix })
}
