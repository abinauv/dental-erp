import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import prisma from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { listLimit } from '@/lib/list-limit'

// GET /api/appointments/waitlist — List waitlist entries
export async function GET(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { searchParams } = new URL(req.url)
    const status = searchParams.get('status')
    const doctorId = searchParams.get('doctorId')
    const page = parseInt(searchParams.get('page') || '1')
    const limit = listLimit(searchParams, 20)

    const where: any = { hospitalId }
    if (status) where.status = status
    if (doctorId) where.doctorId = doctorId

    const [entries, total] = await Promise.all([
      prisma.waitlist.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.waitlist.count({ where }),
    ])

    // Enrich with patient and doctor names
    const patientIds = entries.map((e) => e.patientId)
    const doctorIds = entries.filter((e) => e.doctorId).map((e) => e.doctorId as string)

    const [patients, doctors] = await Promise.all([
      prisma.patient.findMany({
        where: { id: { in: patientIds }, hospitalId },
        select: { id: true, firstName: true, lastName: true, phone: true, patientId: true },
      }),
      doctorIds.length > 0
        ? prisma.staff.findMany({
            where: { id: { in: doctorIds }, hospitalId },
            select: { id: true, firstName: true, lastName: true },
          })
        : Promise.resolve([]),
    ])

    const patientMap = new Map(patients.map((p) => [p.id, p]))
    const doctorMap = new Map(doctors.map((d) => [d.id, d]))

    const enriched = entries.map((entry) => {
      const patient = patientMap.get(entry.patientId)
      const doctor = entry.doctorId ? doctorMap.get(entry.doctorId) : null
      return {
        ...entry,
        patient: patient
          ? {
              id: patient.id,
              patientId: patient.patientId,
              name: `${patient.firstName} ${patient.lastName}`,
              phone: patient.phone,
            }
          : null,
        doctor: doctor
          ? { id: doctor.id, name: `Dr. ${doctor.firstName} ${doctor.lastName}` }
          : null,
      }
    })

    // Summary counts
    const [activeCount, notifiedCount, bookedCount] = await Promise.all([
      prisma.waitlist.count({ where: { hospitalId, status: 'ACTIVE' } }),
      prisma.waitlist.count({ where: { hospitalId, status: 'NOTIFIED' } }),
      prisma.waitlist.count({ where: { hospitalId, status: 'BOOKED' } }),
    ])

    return NextResponse.json({
      entries: enriched,
      total,
      page,
      totalPages: Math.ceil(total / limit),
      summary: { active: activeCount, notified: notifiedCount, booked: bookedCount },
    })
  } catch (err) {
    logger.error({ err }, 'Error fetching waitlist:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch waitlist') },
      { status: 500 }
    )
  }
}

// POST /api/appointments/waitlist — Add patient to waitlist
export async function POST(req: NextRequest) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    if (!['ADMIN', 'RECEPTIONIST', 'DOCTOR'].includes(session.user.role)) {
      return NextResponse.json(
        { error: await translateError('Insufficient permissions') },
        { status: 403 }
      )
    }

    const body = await req.json()
    const { patientId, doctorId, preferredDays, preferredTime, procedureId, notes } = body

    if (!patientId) {
      return NextResponse.json(
        { error: await translateError('Patient is required') },
        { status: 400 }
      )
    }

    // Verify patient exists
    const patient = await prisma.patient.findFirst({
      where: { id: patientId, hospitalId },
    })
    if (!patient) {
      return NextResponse.json(
        { error: await translateError('Patient not found') },
        { status: 404 }
      )
    }

    // Check if patient already has active waitlist entry
    const existing = await prisma.waitlist.findFirst({
      where: {
        hospitalId,
        patientId,
        status: 'ACTIVE',
      },
    })
    if (existing) {
      return NextResponse.json(
        { error: await translateError('Patient is already on the waitlist') },
        { status: 409 }
      )
    }

    // The doctor and the procedure, if named, are this clinic's own
    if (doctorId) {
      const doctor = await prisma.staff.findFirst({
        where: { id: String(doctorId), hospitalId },
        select: { id: true },
      })
      if (!doctor) {
        return NextResponse.json(
          { error: await translateError('Doctor not found') },
          { status: 404 }
        )
      }
    }
    if (procedureId) {
      const procedure = await prisma.procedure.findFirst({
        where: { id: String(procedureId), hospitalId },
        select: { id: true },
      })
      if (!procedure) {
        return NextResponse.json(
          { error: await translateError('Procedure not found') },
          { status: 404 }
        )
      }
    }

    const entry = await prisma.waitlist.create({
      data: {
        hospitalId,
        patientId,
        doctorId: doctorId || null,
        preferredDays: preferredDays || null,
        preferredTime: preferredTime || null,
        procedureId: procedureId || null,
        notes: notes || null,
      },
    })

    return NextResponse.json(entry, { status: 201 })
  } catch (err) {
    logger.error({ err }, 'Error adding to waitlist:')
    return NextResponse.json(
      { error: await translateError('Failed to add to waitlist') },
      { status: 500 }
    )
  }
}

// DELETE /api/appointments/waitlist — Remove from waitlist
export async function DELETE(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'RECEPTIONIST', 'DOCTOR'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json(
        { error: await translateError('Waitlist entry ID is required') },
        { status: 400 }
      )
    }

    const entry = await prisma.waitlist.findFirst({
      where: { id, hospitalId },
    })
    if (!entry) {
      return NextResponse.json(
        { error: await translateError('Waitlist entry not found') },
        { status: 404 }
      )
    }

    await prisma.waitlist.update({
      where: { id },
      data: { status: 'CANCELLED' },
    })

    return NextResponse.json({ message: 'Removed from waitlist' })
  } catch (err) {
    logger.error({ err }, 'Error removing from waitlist:')
    return NextResponse.json(
      { error: await translateError('Failed to remove from waitlist') },
      { status: 500 }
    )
  }
}
