// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import React from 'react'

const url = vi.hoisted(() => ({ query: '' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(url.query),
}))

import AppointmentsPage from '@/app/(dashboard)/appointments/page'

const appointment = (no, firstName) => ({
  id: no,
  appointmentNo: no,
  scheduledDate: '2027-01-05T00:00:00.000Z',
  scheduledTime: '10:30',
  duration: 30,
  chairNumber: 1,
  appointmentType: 'CHECK_UP',
  status: 'SCHEDULED',
  patient: { id: 'p', patientId: 'P1', firstName, lastName: 'X', phone: '1' },
  doctor: { id: 'd', firstName: 'Priya', lastName: 'K', specialization: null },
})
let reply
const asked = () =>
  fetch.mock.calls.map(([path]) => Object.fromEntries(new URL(path, 'http://x').searchParams))
const last = () => asked().at(-1)
const day = () => screen.getByLabelText('Date').value
const press = (name) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  // 01:10 at the clinic's front desk is still the day before in UTC
  vi.setSystemTime(new Date(2027, 0, 5, 1, 10))
  url.query = ''
  reply = async () => ({
    appointments: [],
    pagination: { page: 1, limit: 10, total: 0, totalPages: 0 },
  })
  global.fetch = vi.fn(async (path) => ({ ok: true, json: () => reply(String(path)) }))
})
afterEach(() => vi.useRealTimers())

describe('Appointments', () => {
  it('opens on today, with one request', async () => {
    render(<AppointmentsPage />)
    expect(await screen.findByText(/No appointments on/)).toBeInTheDocument()
    expect(asked()).toEqual([{ page: '1', limit: '10', view: 'list', date: '2027-01-05' }])
    expect(day()).toBe('2027-01-05')
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('steps to the next and the previous day, across months', async () => {
    vi.setSystemTime(new Date(2027, 0, 31, 9))
    render(<AppointmentsPage />)
    await waitFor(() => expect(last().date).toBe('2027-01-31'))
    press('Next day')
    await waitFor(() => expect(last().date).toBe('2027-02-01'))
    press('Previous day')
    press('Previous day')
    await waitFor(() => expect(last().date).toBe('2027-01-30'))
    press('Today')
    await waitFor(() => expect(last().date).toBe('2027-01-31'))
  })

  it('shows every date on request', async () => {
    render(<AppointmentsPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show all dates' }))
    await waitFor(() => expect(last().date).toBeUndefined())
    expect(day()).toBe('')
    expect(screen.getByRole('button', { name: 'All dates' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled()
  })

  it('searches every date, unless a day was chosen', async () => {
    render(<AppointmentsPage />)
    await waitFor(() => expect(last().date).toBe('2027-01-05'))
    const search = screen.getByPlaceholderText(/Search by patient name/)
    fireEvent.change(search, { target: { value: 'Kavya' } })
    await waitFor(() => expect(last()).toMatchObject({ search: 'Kavya' }))
    expect(last().date).toBeUndefined()

    press('Today')
    await waitFor(() => expect(last()).toMatchObject({ search: 'Kavya', date: '2027-01-05' }))
    fireEvent.change(search, { target: { value: '' } })
    await waitFor(() => expect(last().search).toBeUndefined())
    expect(last().date).toBe('2027-01-05')
  })

  it('starts on the first page after a change of day', async () => {
    reply = async (path) => ({
      appointments: [appointment('APT1', 'Kavya')],
      pagination: {
        page: Number(new URL(path, 'http://x').searchParams.get('page')),
        limit: 10,
        total: 25,
        totalPages: 3,
      },
    })
    render(<AppointmentsPage />)
    await screen.findByText('Kavya X')
    press('Next')
    await waitFor(() => expect(last().page).toBe('2'))
    await screen.findByText('Kavya X')
    press('Next day')
    await waitFor(() => expect(last()).toMatchObject({ page: '1', date: '2027-01-06' }))
  })

  it('does not show one day’s visits under another day', async () => {
    const answers = {}
    reply = (path) =>
      new Promise(
        (resolve) => (answers[new URL(path, 'http://x').searchParams.get('date')] = resolve)
      )
    render(<AppointmentsPage />)
    await waitFor(() => expect(answers['2027-01-05']).toBeDefined())
    press('Next day')
    await waitFor(() => expect(answers['2027-01-06']).toBeDefined())
    const page = (name) => ({
      appointments: [appointment(name, name)],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
    })
    await act(async () => answers['2027-01-06'](page('Tomorrow')))
    await act(async () => answers['2027-01-05'](page('Yesterday')))
    expect(screen.getByText('Tomorrow X')).toBeInTheDocument()
    expect(screen.queryByText('Yesterday X')).toBeNull()
  })

  it('moves on to the new day on a screen left open overnight', async () => {
    render(<AppointmentsPage />)
    await waitFor(() => expect(last().date).toBe('2027-01-05'))
    vi.setSystemTime(new Date(2027, 0, 6, 8, 30))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(last().date).toBe('2027-01-06'))
  })

  it('takes the status from the link in the queue', async () => {
    url.query = 'status=COMPLETED'
    render(<AppointmentsPage />)
    await waitFor(() => expect(last()).toMatchObject({ status: 'COMPLETED', date: '2027-01-05' }))
  })
})
