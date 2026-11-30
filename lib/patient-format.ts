/**
 * A stored blood group (`O_POSITIVE`) as the patient forms write it (`O+`).
 * Anything else is shown as stored.
 */
export function bloodGroupLabel(value: string | null | undefined): string {
  if (!value) return ''
  return value.replace(/_POSITIVE$/, '+').replace(/_NEGATIVE$/, '-')
}
