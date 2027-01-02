// Which rows of the Setting table hold a secret, and which belong to a page
// with a route of its own. The settings API never sends a secret back: the page
// learns only that one is saved.

/** Settings whose value is a password or a key. */
const SECRET_SETTING_KEYS = new Set(['email.smtp.password', 'sms.apiKey', 'sms.authKey'])

/** Settings saved as one JSON object, and the members of it that are secrets. */
const SECRET_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  email_settings: ['smtp_password'],
  sms_settings: ['apiKey', 'authKey'],
}

/** Changed only through their own routes, which check what they're given. */
const RESERVED_CATEGORIES = new Set(['security', 'email', 'sms', 'reviews'])
const RESERVED_KEY = /^(email|sms|security|password)[._A-Z]|^(email|sms|reviews)_settings$/
const REVIEW_KEYS = ['google_review_url', 'auto_review_requests', 'review_request_delay_hours']

export const SECURITY_SETTING_KEYS = [
  'passwordMinLength',
  'passwordRequireUppercase',
  'passwordRequireLowercase',
  'passwordRequireNumbers',
  'passwordRequireSpecialChars',
  // Saved by earlier versions and never used. Nothing may bring them to life by
  // accident: clinics have them with values they never chose.
  'passwordExpiryDays',
  'sessionTimeoutMinutes',
  'maxLoginAttempts',
  'lockoutDurationMinutes',
  'requireTwoFactor',
  'allowedIPs',
  'blockedIPs',
] as const

export function isSecretSetting(key: string): boolean {
  return SECRET_SETTING_KEYS.has(key)
}

/** The JSON a saved form holds, without its secrets. */
export function withoutSecretMembers(key: string, form: unknown): Record<string, unknown> {
  if (typeof form !== 'object' || form === null || Array.isArray(form)) return {}
  const secrets = SECRET_MEMBERS[key] ?? []
  return Object.fromEntries(Object.entries(form).filter(([name]) => !secrets.includes(name)))
}

/** A Setting row as the API may return it. */
export function settingForResponse<T extends { key: string; value: string }>(row: T): T {
  if (isSecretSetting(row.key)) return { ...row, value: '' }
  if (SECRET_MEMBERS[row.key]) {
    try {
      return { ...row, value: JSON.stringify(withoutSecretMembers(row.key, JSON.parse(row.value))) }
    } catch {
      return { ...row, value: '' }
    }
  }
  return row
}

/** Whether the general settings API must leave this one to its own page. */
export function isReservedSetting(key: string, category?: string | null): boolean {
  return (
    RESERVED_KEY.test(key) ||
    REVIEW_KEYS.includes(key) ||
    (SECURITY_SETTING_KEYS as readonly string[]).includes(key) ||
    (category != null && RESERVED_CATEGORIES.has(category))
  )
}
