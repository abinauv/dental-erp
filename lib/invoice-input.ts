import { moneyFrom } from '@/lib/money'

/** Why an invoice from a request can't be written, as a message for translateError. */
export function invoiceProblem(input: {
  items?: unknown
  discountType?: unknown
  discountValue?: unknown
  cgstRate?: unknown
  sgstRate?: unknown
}): string | null {
  if (input.items !== undefined) {
    const valid =
      Array.isArray(input.items) &&
      input.items.every(
        (item) =>
          typeof item?.description === 'string' &&
          item.description.trim() !== '' &&
          Number.isInteger(item.quantity) &&
          item.quantity > 0 &&
          moneyFrom(item.unitPrice, { zero: true }) !== null
      )
    if (!valid) {
      return 'Each item needs a description, a whole quantity above 0 and a price of 0 or more'
    }
  }
  const discount = input.discountValue ?? 0
  if (
    !moneyFrom(discount, { zero: true }) ||
    (input.discountType === 'PERCENTAGE' && Number(discount) > 100)
  ) {
    return 'The discount must be 0 or more, and at most 100 percent'
  }
  for (const rate of [input.cgstRate ?? 0, input.sgstRate ?? 0]) {
    if (!(Number(rate) >= 0 && Number(rate) <= 100)) return 'A tax rate must be between 0 and 100'
  }
  return null
}
