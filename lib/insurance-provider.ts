/**
 * An insurer as the API returns it: the saved portal password stays on the
 * server, and `hasPortalPassword` says whether there is one.
 */
export function providerForResponse<T extends { portalPassword: string | null }>({
  portalPassword,
  ...provider
}: T): Omit<T, 'portalPassword'> & { hasPortalPassword: boolean } {
  return { ...provider, hasPortalPassword: !!portalPassword }
}
