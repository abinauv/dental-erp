// /signup shows the form while a new clinic may sign up, and otherwise says
// where to go instead.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const h = vi.hoisted(() => ({ open: vi.fn() }))

vi.mock('@/lib/clinic-signup', () => ({ clinicSignupOpen: h.open }))
vi.mock('@/components/auth/signup-form', () => ({
  SignupForm: () => <form aria-label="sign-up" />,
}))
vi.mock('next-intl/server', async () => {
  const { useTranslations } = await import('next-intl')
  return { getTranslations: async (namespace: string) => useTranslations(namespace) }
})

import SignupPage from '@/app/(auth)/signup/page'

describe('SignupPage', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows the form while sign-up is open', async () => {
    h.open.mockResolvedValue(true)
    render(await SignupPage())
    expect(screen.getByRole('form', { name: 'sign-up' })).toBeInTheDocument()
  })

  it('says sign-up is closed, and links to the sign-in page', async () => {
    h.open.mockResolvedValue(false)
    render(await SignupPage())
    expect(screen.queryByRole('form')).not.toBeInTheDocument()
    expect(screen.getByText('Sign-up is closed')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to sign-in' })).toHaveAttribute('href', '/login')
  })
})
