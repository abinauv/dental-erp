import { describe, it, expect } from 'vitest'
import {
  isReservedSetting,
  isSecretSetting,
  settingForResponse,
  withoutSecretMembers,
} from '@/lib/clinic-settings'

describe('settingForResponse', () => {
  it.each(['email.smtp.password', 'sms.apiKey', 'sms.authKey'])('blanks %s', (key) => {
    expect(isSecretSetting(key)).toBe(true)
    expect(settingForResponse({ key, value: 'saved-secret', category: 'x' })).toEqual({
      key,
      value: '',
      category: 'x',
    })
  })

  it('takes the secrets out of a form saved as JSON', () => {
    const email = settingForResponse({
      key: 'email_settings',
      value: JSON.stringify({ smtp_host: 'mail.example.com', smtp_password: 'saved-secret' }),
    })
    expect(JSON.parse(email.value)).toEqual({ smtp_host: 'mail.example.com' })

    const sms = settingForResponse({
      key: 'sms_settings',
      value: JSON.stringify({ gateway: 'MSG91', apiKey: 'saved-secret', authKey: 'saved-secret' }),
    })
    expect(JSON.parse(sms.value)).toEqual({ gateway: 'MSG91' })
  })

  it('blanks such a form when it cannot be read', () => {
    const row = { key: 'email_settings', value: '{"smtp_password":"saved-secret"' }
    expect(settingForResponse(row).value).toBe('')
  })

  it('leaves every other setting as it is', () => {
    const row = { key: 'billing.taxRate', value: '18' }
    expect(settingForResponse(row)).toBe(row)
  })
})

describe('withoutSecretMembers', () => {
  it('gives an empty form for anything that isn’t one', () => {
    for (const value of [null, 'text', 5, ['a']]) {
      expect(withoutSecretMembers('sms_settings', value)).toEqual({})
    }
  })
})

describe('isReservedSetting', () => {
  it.each([
    'email.smtp.host',
    'email.signature',
    'sms.apiKey',
    'email_settings',
    'sms_settings',
    'reviews_settings',
    'passwordMinLength',
    'sessionTimeoutMinutes',
    'allowedIPs',
  ])('leaves %s to its own page', (key) => {
    expect(isReservedSetting(key)).toBe(true)
  })

  it.each(['email', 'sms', 'reviews', 'security'])('leaves the %s category too', (category) => {
    expect(isReservedSetting('anything', category)).toBe(true)
  })

  it.each(['google_review_url', 'auto_review_requests', 'review_request_delay_hours'])(
    'leaves the review setting %s too, whatever the category',
    (key) => {
      expect(isReservedSetting(key)).toBe(true)
    }
  )

  it.each(['billing.taxRate', 'appointments.slotDuration', 'ai_chat_enabled'])(
    'lets the general settings API change %s',
    (key) => {
      expect(isReservedSetting(key, 'general')).toBe(false)
    }
  )
})
