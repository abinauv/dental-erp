// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('@/hooks/use-toast', () => {
  const toast = vi.fn()
  return { useToast: () => ({ toast }) }
})

import DevicesPage from '@/app/(dashboard)/devices/page'

const device = (id: string, name: string, hasApiKey: boolean) => ({
  id,
  name,
  type: 'SENSOR',
  status: 'OFFLINE',
  hasApiKey,
  dataLogs: [],
})

describe('Devices page: API keys', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) => ({
      ok: true,
      json: async () =>
        init?.method === 'PUT'
          ? { id: 'd1', hasApiKey: true, apiKey: 'derp_shown-once' }
          : {
              devices: [device('d1', 'Old chair', false), device('d2', 'Oximeter', true)],
              summary: { total: 2, online: 0, offline: 2, error: 0, maintenance: 0 },
            },
    }))
    vi.stubGlobal('fetch', fetchMock)
  })

  const puts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')

  it('creates a key for a device that has none, and shows it', async () => {
    render(<DevicesPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Create API key' }))

    expect(await screen.findByLabelText('API key')).toHaveValue('derp_shown-once')
    expect(screen.getByLabelText(/Device ID/)).toHaveValue('d1')
    expect(screen.getByText(/can't be shown again/)).toBeInTheDocument()
    expect(JSON.parse(puts()[0][1].body)).toEqual({ id: 'd1', rotateApiKey: true })
  })

  it('asks first when the device has a key, as the old one stops working', async () => {
    render(<DevicesPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'New API key' }))

    expect(await screen.findByText(/new API key for Oximeter/)).toBeInTheDocument()
    expect(puts()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await waitFor(() => expect(puts()).toHaveLength(1))
  })
})
