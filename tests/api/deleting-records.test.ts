/** Who may delete a patient, an appointment or a document, and when. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const state = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(async (roles?: string[]) =>
    roles && !roles.includes(state.role)
      ? { error: NextResponse.json({}, { status: 403 }), hospitalId: null, user: null }
      : { error: null, hospitalId: 'clinic-1', user: { id: 'u1', role: state.role } }
  ),
}))

const db = vi.hoisted(() => ({
  patient: { findFirst: vi.fn(), update: vi.fn() },
  appointment: { findFirst: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
  document: { findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ default: db, prisma: db }))
const removeFile = vi.hoisted(() => vi.fn())
vi.mock('@/lib/storage', async (original) => ({
  ...(await original<object>()),
  getStorage: () => ({ delete: removeFile }),
}))

import { DELETE as deletePatient } from '@/app/api/patients/[id]/route'
import { DELETE as deleteAppointment } from '@/app/api/appointments/[id]/route'
import { DELETE as deleteDocument } from '@/app/api/patients/[id]/documents/[documentId]/route'

const ROLES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT', 'LAB_TECH']
const request = (query = '') =>
  new NextRequest(`http://localhost/api/x${query}`, { method: 'DELETE' })
const ctx: any = { params: Promise.resolve({ id: 'row-1', documentId: 'd1' }) }

describe('deleting records', () => {
  beforeEach(() => {
    state.role = 'ADMIN'
    db.patient.findFirst.mockResolvedValue({ id: 'row-1' })
    db.appointment.findFirst.mockResolvedValue({ id: 'row-1', status: 'SCHEDULED', treatments: [] })
    db.document.findFirst.mockResolvedValue({ id: 'd1', filePath: 'clinic-1/documents/p1/a.png' })
  })

  it.each(ROLES)('%s', async (role) => {
    state.role = role
    const mayPatient = role === 'ADMIN'
    expect((await deletePatient(request(), ctx)).status).toBe(mayPatient ? 200 : 403)
    expect(db.patient.update.mock.calls.length).toBe(mayPatient ? 1 : 0)
    expect(db.appointment.updateMany.mock.calls.length).toBe(mayPatient ? 1 : 0)

    const mayAppointment = ['ADMIN', 'RECEPTIONIST'].includes(role)
    expect((await deleteAppointment(request(), ctx)).status).toBe(mayAppointment ? 200 : 403)
    expect(db.appointment.delete.mock.calls.length).toBe(mayAppointment ? 1 : 0)

    // Anyone archives a document; destroying it and its file is the admin's.
    expect((await deleteDocument(request(), ctx)).status).toBe(200)
    expect(removeFile).not.toHaveBeenCalled()
    const mayDestroy = role === 'ADMIN'
    const destroyed = await deleteDocument(request('?permanent=true'), ctx)
    expect(destroyed.status).toBe(mayDestroy ? 200 : 403)
    expect(removeFile.mock.calls.length).toBe(mayDestroy ? 1 : 0)
    expect(db.document.delete.mock.calls.length).toBe(mayDestroy ? 1 : 0)
  })

  it.each([
    ['SCHEDULED', 200],
    ['CONFIRMED', 200],
    ['CANCELLED', 200],
    ['NO_SHOW', 200],
    ['CHECKED_IN', 400],
    ['IN_PROGRESS', 400],
    ['COMPLETED', 400],
  ])('an appointment that is %s: %i', async (status, expected) => {
    db.appointment.findFirst.mockResolvedValue({ id: 'row-1', status, treatments: [] })
    expect((await deleteAppointment(request(), ctx)).status).toBe(expected)
    expect(db.appointment.delete.mock.calls.length).toBe(expected === 200 ? 1 : 0)
  })
})
