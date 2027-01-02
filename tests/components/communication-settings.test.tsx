// Settings → Communications never gets a saved key or password from the server.
// It says that one is saved, and sends one only when it was typed in.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: h.toast }) }))

import CommunicationSettingsPage from '@/app/(dashboard)/settings/communications/page'

const SAVED = 'Saved. Leave blank to keep it'

/** Open the page with these settings saved; gives back what it then posts. */
async function open(settings: Record<string, unknown>) {
  const posted: any[] = []
  global.fetch = vi.fn(async (_url: any, init?: any) => {
    if (init?.method === 'POST') posted.push(JSON.parse(init.body))
    return { ok: true, status: 200, json: async () => settings }
  }) as any
  const { container } = render(<CommunicationSettingsPage />)
  await waitFor(() => expect(container.querySelector('#sms-api-key')).not.toBeNull())
  return {
    posted,
    apiKey: () => container.querySelector('#sms-api-key') as HTMLInputElement,
  }
}

describe('Settings → Communications', () => {
  beforeEach(() => vi.clearAllMocks())

  it('says that a key is saved, and keeps it when nothing is typed', async () => {
    const page = await open({ sms: { gateway: 'MSG91', apiKey_set: true } })
    await waitFor(() => expect(page.apiKey().placeholder).toBe(SAVED))
    expect(page.apiKey().value).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Save SMS Settings' }))
    await waitFor(() => expect(page.posted).toHaveLength(1))
    expect(page.posted[0].type).toBe('sms')
    expect(page.posted[0].settings).not.toHaveProperty('apiKey')
  })

  it('sends a key that was typed in, then clears the field', async () => {
    const page = await open({ sms: { gateway: 'MSG91', apiKey_set: false } })
    expect(page.apiKey().placeholder).not.toBe(SAVED)

    fireEvent.change(page.apiKey(), { target: { value: 'typed-key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save SMS Settings' }))

    await waitFor(() => expect(page.posted).toHaveLength(1))
    expect(page.posted[0].settings.apiKey).toBe('typed-key')
    await waitFor(() => expect(page.apiKey().value).toBe(''))
    expect(page.apiKey().placeholder).toBe(SAVED)
  })
})
