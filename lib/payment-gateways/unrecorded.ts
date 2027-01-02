/**
 * Gateways whose payments the app doesn't record by itself: their messages about a
 * payment don't get through to the invoice. They are offered only to a clinic that
 * has one switched on already, with a notice to check its payments by hand.
 */
const UNRECORDED = ['PHONEPE', 'PAYTM'] as const
export type UnrecordedGateway = (typeof UNRECORDED)[number]

/** The gateway a clinic has to check by hand, or null. */
export function unrecordedGateway(
  config: { provider: string; isEnabled: boolean } | null | undefined
): UnrecordedGateway | null {
  const found = UNRECORDED.find((gateway) => gateway === config?.provider)
  return config?.isEnabled && found ? found : null
}

/** Whether a clinic may save this gateway: any, but these only while it uses it. */
export function mayUseGateway(
  provider: string,
  saved: { provider: string; isEnabled: boolean } | null
): boolean {
  return (
    !(UNRECORDED as readonly string[]).includes(provider) || unrecordedGateway(saved) === provider
  )
}
