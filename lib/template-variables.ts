import { escapeHtml } from '@/lib/html'

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]{1,64})\s*\}\}/g

/**
 * Fill a message template's {{variable}} placeholders.
 *
 * The values are data, never patterns or markup: one fixed expression finds the
 * placeholders, a value is inserted as it is (a "$&" in a name stays a "$&"),
 * and with `html` it is escaped, because the template is the clinic's HTML but
 * the values are names and numbers people typed in. A placeholder nobody gave a
 * value for is left alone.
 */
export function fillTemplate(
  template: string,
  variables: Record<string, unknown>,
  options: { html?: boolean } = {}
): string {
  return template.replace(PLACEHOLDER, (placeholder, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(variables, key)) return placeholder
    const value = variables[key]
    const text =
      typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : ''
    return options.html ? escapeHtml(text) : text
  })
}
