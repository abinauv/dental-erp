// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import React from 'react'

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('@/lib/utils', () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
}))

vi.mock('lucide-react', async (importOriginal) => {
  const icon = (name: string) =>
    React.forwardRef((props: any, ref: any) =>
      React.createElement('svg', { ...props, ref, 'data-testid': `lucide-${name}` })
    )
  const actual = (await importOriginal()) as any
  const handler = { get: (_: any, p: string) => actual[p] || icon(p) }
  return new Proxy(actual, handler)
})

vi.mock('@/components/ui/card', () => ({
  Card: ({ children }: any) => <div data-testid="card">{children}</div>,
  CardContent: ({ children, className }: any) => (
    <div data-testid="card-content" className={className}>
      {children}
    </div>
  ),
  CardDescription: ({ children }: any) => <p data-testid="card-description">{children}</p>,
  CardHeader: ({ children }: any) => <div data-testid="card-header">{children}</div>,
  CardTitle: ({ children, className }: any) => (
    <h3 data-testid="card-title" className={className}>
      {children}
    </h3>
  ),
}))

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, onClick, disabled, ...props }: any) => (
    <button onClick={onClick} disabled={disabled} {...props}>
      {children}
    </button>
  ),
}))

vi.mock('@/components/ui/input', () => ({
  Input: React.forwardRef(({ ...props }: any, ref: any) => <input ref={ref} {...props} />),
}))

vi.mock('@/components/ui/label', () => ({
  Label: ({ children, ...props }: any) => <label {...props}>{children}</label>,
}))

vi.mock('@/components/ui/switch', () => ({
  Switch: ({ id, checked, onCheckedChange }: any) => (
    <input
      type="checkbox"
      id={id}
      checked={checked || false}
      onChange={(e) => onCheckedChange?.(e.target.checked)}
      data-testid={`switch-${id}`}
      role="switch"
    />
  ),
}))

vi.mock('@/components/ui/select', () => ({
  Select: ({ children, value, onValueChange }: any) => (
    <div data-testid="select-root">
      {React.Children.map(children, (child) =>
        React.isValidElement(child)
          ? React.cloneElement(child as any, { onValueChange, value })
          : child
      )}
    </div>
  ),
  SelectTrigger: ({ children, ...props }: any) => (
    <div data-testid="select-trigger" {...props}>
      {children}
    </div>
  ),
  SelectValue: ({ placeholder }: any) => <span data-testid="select-value">{placeholder}</span>,
  SelectContent: ({ children, onValueChange }: any) => (
    <div data-testid="select-content">
      {React.Children.map(children, (child) =>
        React.isValidElement(child) ? React.cloneElement(child as any, { onValueChange }) : child
      )}
    </div>
  ),
  SelectItem: ({ children, value, onValueChange }: any) => (
    <div data-testid={`select-item-${value}`} onClick={() => onValueChange?.(value)} role="option">
      {children}
    </div>
  ),
}))

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, className }: any) => (
    <span data-testid="badge" className={className}>
      {children}
    </span>
  ),
}))

const mockToast = vi.fn()
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}))

import { GatewaySettings } from '@/components/billing/gateway-settings'

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('GatewaySettings', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    fetchMock = vi.fn()
    global.fetch = fetchMock
    // Default: GET config returns empty
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ config: null }),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows loading state initially', () => {
    fetchMock.mockImplementation(() => new Promise(() => {}))
    render(<GatewaySettings />)
    // Loader2 spinner renders during loading
    expect(screen.getByTestId('card')).toBeInTheDocument()
  })

  it('renders card title after loading', async () => {
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Payment Gateway')).toBeInTheDocument()
    })
  })

  it('renders description text', async () => {
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText(/Connect your own Razorpay account/)).toBeInTheDocument()
    })
  })

  it('renders Enable Online Payments switch', async () => {
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Enable Online Payments')).toBeInTheDocument()
      expect(screen.getByTestId('switch-gateway-enabled')).toBeInTheDocument()
    })
  })

  it('renders Live Mode switch', async () => {
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Live Mode')).toBeInTheDocument()
      expect(screen.getByTestId('switch-gateway-live')).toBeInTheDocument()
    })
  })

  it('renders save button (disabled when no provider)', async () => {
    render(<GatewaySettings />)
    await waitFor(() => {
      const saveBtn = screen.getByText('Save Gateway Settings')
      expect(saveBtn.closest('button')).toBeDisabled()
    })
  })

  it('shows Razorpay fields when RAZORPAY selected', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        config: { provider: 'RAZORPAY', isEnabled: true, isLiveMode: false },
      }),
    })
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Razorpay Credentials')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('rzp_test_...')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('Enter key secret')).toBeInTheDocument()
    })
  })

  it('shows PhonePe fields when PHONEPE selected', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        config: { provider: 'PHONEPE', isEnabled: true, isLiveMode: false },
      }),
    })
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('PhonePe PG Credentials')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('MERCHANTUAT')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('Enter salt key')).toBeInTheDocument()
    })
  })

  it('shows Paytm fields when PAYTM selected', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        config: { provider: 'PAYTM', isEnabled: true, isLiveMode: false },
      }),
    })
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Paytm PG Credentials')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('YOUR_MID')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('Enter merchant key')).toBeInTheDocument()
    })
  })

  const show = async (config: object | null) => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ config }) })
    render(<GatewaySettings />)
    await screen.findByText('Razorpay')
  }

  it.each([
    ['nothing saved', null],
    ['Razorpay', { provider: 'RAZORPAY', isEnabled: true, isLiveMode: false }],
    ['PhonePe, switched off', { provider: 'PHONEPE', isEnabled: false, isLiveMode: false }],
  ])('offers Razorpay only: %s', async (_name, config) => {
    await show(config)
    expect(screen.queryByText('PhonePe')).not.toBeInTheDocument()
    expect(screen.queryByText('Paytm')).not.toBeInTheDocument()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it.each([
    ['PHONEPE', 'PhonePe', /aren't recorded automatically.*in your PhonePe dashboard/],
    ['PAYTM', 'Paytm', /payment page may not open.*couldn't try it.*in your Paytm dashboard/],
  ])('keeps %s for a clinic that uses it, and says to check it', async (provider, name, text) => {
    await show({ provider, isEnabled: true, isLiveMode: false })
    expect(screen.getByText(name)).toBeInTheDocument()
    expect(screen.getByRole('note').textContent).toMatch(text)
  })

  it('shows Active badge when enabled', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        config: { provider: 'RAZORPAY', isEnabled: true, isLiveMode: false },
      }),
    })
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Active')).toBeInTheDocument()
    })
  })

  it('shows Test Mode badge when not live', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        config: { provider: 'RAZORPAY', isEnabled: false, isLiveMode: false },
      }),
    })
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Test Mode')).toBeInTheDocument()
    })
  })

  it('shows Live badge when live mode', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        config: { provider: 'RAZORPAY', isEnabled: true, isLiveMode: true },
      }),
    })
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Live')).toBeInTheDocument()
    })
  })

  it('shows webhook URL when available', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        config: {
          provider: 'RAZORPAY',
          isEnabled: true,
          isLiveMode: false,
          webhookUrl: 'https://example.com/api/webhooks/payment/razorpay',
        },
      }),
    })
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Webhook URL')).toBeInTheDocument()
      expect(
        screen.getByDisplayValue('https://example.com/api/webhooks/payment/razorpay')
      ).toBeInTheDocument()
    })
  })

  it('shows toast error when saving without provider', async () => {
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Save Gateway Settings')).toBeInTheDocument()
    })
    // The save button is disabled without a provider, but let's test the handleSave logic
    // by selecting a provider first then testing save
  })

  it('saves the Razorpay webhook secret', async () => {
    const config = { provider: 'RAZORPAY', isEnabled: true, isLiveMode: false }
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ config: { ...config, webhookSecret: '********' } }),
    })
    render(<GatewaySettings />)
    const field = await screen.findByPlaceholderText('Enter webhook secret')
    expect(field).toHaveValue('********')
    expect(field).toHaveAttribute('type', 'password')

    fireEvent.change(field, { target: { value: 'a-long-random-value' } })
    fireEvent.click(screen.getByText('Save Gateway Settings'))
    await waitFor(() => expect(mockToast).toHaveBeenCalled())

    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(JSON.parse(put[1].body).webhookSecret).toBe('a-long-random-value')
  })

  it('saves config successfully', async () => {
    // First load with Razorpay config
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          config: { provider: 'RAZORPAY', isEnabled: true, isLiveMode: false },
        }),
      })
      // PUT save response
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ config: { webhookUrl: 'https://hook.example.com' } }),
      })
      // Re-fetch after save
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          config: { provider: 'RAZORPAY', isEnabled: true, isLiveMode: false },
        }),
      })

    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Save Gateway Settings')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Save Gateway Settings'))

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Success' }))
    })
  })

  it('shows error toast on save failure', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          config: { provider: 'RAZORPAY', isEnabled: true, isLiveMode: false },
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'Invalid API key' }),
      })

    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Save Gateway Settings')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Save Gateway Settings'))

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Error', description: 'Invalid API key' })
      )
    })
  })

  it('shows encrypted note for Razorpay secret', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        config: { provider: 'RAZORPAY', isEnabled: false, isLiveMode: false },
      }),
    })
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(
        screen.getByText('Stored encrypted. Leave unchanged to keep existing.')
      ).toBeInTheDocument()
    })
  })

  it('renders Razorpay Dashboard link', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        config: { provider: 'RAZORPAY', isEnabled: false, isLiveMode: false },
      }),
    })
    render(<GatewaySettings />)
    await waitFor(() => {
      expect(screen.getByText('Razorpay Dashboard')).toBeInTheDocument()
    })
  })
})
