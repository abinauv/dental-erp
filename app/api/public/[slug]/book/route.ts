import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { translateError } from '@/lib/i18n/api-messages'
import { typedPhone } from '@/lib/patient-auth'
import { isTime } from '@/lib/working-hours'
import { AppointmentType } from '@/lib/generated/prisma/enums'
import { z } from 'zod'

const bookingSchema = z.object({
  phone: z.unknown().transform(typedPhone),
  doctorId: z.string().min(1).max(64),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  time: z.string().refine(isTime),
  type: z.enum(AppointmentType).catch('CONSULTATION'),
  chiefComplaint: z.string().trim().max(500).nullish(),
})

/**
 * POST: Public booking endpoint.
 * Requires patient phone verification (patient must exist).
 * Body: { phone, doctorId, date, time, type, chiefComplaint }
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params

    // Unauthenticated endpoint: throttle per IP before anything is looked up,
    // and per phone.
    const WINDOW = 10 * 60 * 1000
    const tooMany = async () =>
      NextResponse.json(
        { error: await translateError('Too many booking attempts. Please try again later.') },
        { status: 429 }
      )
    if (!(await checkRateLimit(`public-book-ip:${getClientIp(req)}`, 20, WINDOW)).allowed) {
      return tooMany()
    }
    const parsed = bookingSchema.safeParse(await req.json())
    const phone = parsed.success ? parsed.data.phone : null
    if (!parsed.success || !phone) {
      return NextResponse.json(
        { error: await translateError('Phone, doctor, date, and time are required') },
        { status: 400 }
      )
    }
    const counted = `public-book:${slug.toLowerCase()}:${phone.replace(/\D/g, '')}`
    if (!(await checkRateLimit(counted, 10, WINDOW)).allowed) return tooMany()

    const { doctorId, date, time, type, chiefComplaint } = parsed.data

    const hospital = await prisma.hospital.findUnique({
      where: { slug },
      select: { id: true, isActive: true, patientPortalEnabled: true },
    })

    if (!hospital?.isActive) {
      return NextResponse.json({ error: await translateError('Clinic not found') }, { status: 404 })
    }

    if (!hospital.patientPortalEnabled) {
      return NextResponse.json(
        { error: await translateError('Online booking is not enabled') },
        { status: 403 }
      )
    }

    // Find patient by phone
    const patient = await prisma.patient.findFirst({
      where: { hospitalId: hospital.id, phone, isActive: true },
      select: { id: true, firstName: true, lastName: true },
    })

    if (!patient) {
      return NextResponse.json(
        {
          error: await translateError(
            'No patient account found with this phone number. Please contact the clinic.'
          ),
        },
        { status: 404 }
      )
    }

    // Verify doctor
    const doctor = await prisma.staff.findFirst({
      where: { id: doctorId, hospitalId: hospital.id },
      select: { id: true, firstName: true, lastName: true },
    })

    if (!doctor) {
      return NextResponse.json({ error: await translateError('Doctor not found') }, { status: 404 })
    }

    // Check for duplicate booking
    const dateObj = new Date(date.slice(0, 10))
    if (Number.isNaN(dateObj.getTime())) {
      return NextResponse.json({ error: await translateError('Invalid date') }, { status: 400 })
    }
    const existing = await prisma.appointment.findFirst({
      where: {
        hospitalId: hospital.id,
        patientId: patient.id,
        doctorId,
        scheduledDate: dateObj,
        scheduledTime: time,
        status: { notIn: ['CANCELLED', 'NO_SHOW', 'RESCHEDULED'] },
      },
    })

    if (existing) {
      return NextResponse.json(
        { error: await translateError('You already have a booking at this time') },
        { status: 409 }
      )
    }

    // Generate appointment number
    const lastAppt = await prisma.appointment.findFirst({
      where: { hospitalId: hospital.id },
      orderBy: { createdAt: 'desc' },
      select: { appointmentNo: true },
    })
    const lastNum = lastAppt ? parseInt(lastAppt.appointmentNo.replace(/\D/g, '')) || 0 : 0
    const appointmentNo = `APT${String(lastNum + 1).padStart(5, '0')}`

    const appointment = await prisma.appointment.create({
      data: {
        hospitalId: hospital.id,
        appointmentNo,
        patientId: patient.id,
        doctorId,
        scheduledDate: dateObj,
        scheduledTime: time,
        appointmentType: type,
        status: 'SCHEDULED',
        chiefComplaint: chiefComplaint || null,
      },
    })

    return NextResponse.json(
      {
        success: true,
        appointment: {
          appointmentNo: appointment.appointmentNo,
          date: appointment.scheduledDate,
          time: appointment.scheduledTime,
          doctor: `Dr. ${doctor.firstName} ${doctor.lastName}`,
        },
      },
      { status: 201 }
    )
  } catch (err: unknown) {
    logger.error({ err }, 'Public booking error:')
    return NextResponse.json(
      { error: await translateError('Failed to book appointment') },
      { status: 500 }
    )
  }
}
