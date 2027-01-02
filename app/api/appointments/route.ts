import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { numberMatches, patientMatches } from '@/lib/record-search'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { createRoom } from '@/lib/services/video.service'
import { logger } from '@/lib/logger'
import { clinicDateTime, clinicNow } from '@/lib/clinic-time'
import { translateError } from '@/lib/i18n/api-messages'
import { listLimit } from '@/lib/list-limit'

// Generate unique appointment number for the hospital
async function generateAppointmentNo(hospitalId: string): Promise<string> {
  const today = new Date()
  const prefix = `APT${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`

  const lastAppointment = await prisma.appointment.findFirst({
    where: {
      hospitalId,
      appointmentNo: {
        startsWith: prefix,
      },
    },
    orderBy: {
      appointmentNo: 'desc',
    },
  })

  if (lastAppointment) {
    const lastNumber = parseInt(lastAppointment.appointmentNo.slice(-4))
    return `${prefix}${String(lastNumber + 1).padStart(4, '0')}`
  }

  return `${prefix}0001`
}

// GET - List appointments with filters
export async function GET(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { searchParams } = new URL(request.url)
    const page = parseInt(searchParams.get('page') || '1')
    const limit = listLimit(searchParams, 10)
    const search = searchParams.get('search') || ''
    const status = searchParams.get('status') || ''
    const date = searchParams.get('date') || ''
    const doctorId = searchParams.get('doctorId') || ''
    const patientId = searchParams.get('patientId') || ''
    const type = searchParams.get('type') || ''
    const view = searchParams.get('view') || 'list' // list, day, week, month

    const skip = (page - 1) * limit

    // The calendar views aren't paged: the day, week or month is their limit.
    const calendar = ['day', 'week', 'month'].includes(view)
    if (calendar && isNaN(new Date(date).getTime())) {
      return NextResponse.json({ error: await translateError('Date is required') }, { status: 400 })
    }

    // Build where clause - always include hospitalId
    const where: any = { hospitalId }

    if (search) {
      where.OR = await Promise.all([
        numberMatches('Appointment', hospitalId, search),
        patientMatches(hospitalId, search, ['firstName', 'lastName', 'phone']),
      ])
    }

    if (status) {
      where.status = status
    }

    if (date) {
      const dateObj = new Date(date)
      where.scheduledDate = dateObj
    }

    if (doctorId) {
      where.doctorId = doctorId
    }

    if (patientId) {
      where.patientId = patientId
    }

    if (type) {
      where.appointmentType = type
    }

    // For calendar views, get date range
    if (view === 'day' && date) {
      const dayStart = new Date(date)
      dayStart.setHours(0, 0, 0, 0)
      const dayEnd = new Date(date)
      dayEnd.setHours(23, 59, 59, 999)
      where.scheduledDate = {
        gte: dayStart,
        lte: dayEnd,
      }
    } else if (view === 'week' && date) {
      const weekStart = new Date(date)
      weekStart.setDate(weekStart.getDate() - weekStart.getDay())
      weekStart.setHours(0, 0, 0, 0)
      const weekEnd = new Date(weekStart)
      weekEnd.setDate(weekEnd.getDate() + 6)
      weekEnd.setHours(23, 59, 59, 999)
      where.scheduledDate = {
        gte: weekStart,
        lte: weekEnd,
      }
    } else if (view === 'month' && date) {
      const monthStart = new Date(date)
      monthStart.setDate(1)
      monthStart.setHours(0, 0, 0, 0)
      const monthEnd = new Date(monthStart)
      monthEnd.setMonth(monthEnd.getMonth() + 1)
      monthEnd.setDate(0)
      monthEnd.setHours(23, 59, 59, 999)
      where.scheduledDate = {
        gte: monthStart,
        lte: monthEnd,
      }
    }

    const [appointments, total] = await Promise.all([
      prisma.appointment.findMany({
        where,
        include: {
          patient: {
            select: {
              id: true,
              patientId: true,
              firstName: true,
              lastName: true,
              phone: true,
              email: true,
            },
          },
          doctor: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              specialization: true,
            },
          },
        },
        orderBy: [{ scheduledDate: 'asc' }, { scheduledTime: 'asc' }],
        skip: calendar ? undefined : skip,
        take: calendar ? undefined : limit,
      }),
      prisma.appointment.count({ where }),
    ])

    return NextResponse.json({
      appointments,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    })
  } catch (error) {
    logger.error({ err: error }, 'Error fetching appointments:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch appointments') },
      { status: 500 }
    )
  }
}

// POST - Create new appointment
export async function POST(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await request.json()
    const {
      patientId,
      doctorId,
      scheduledDate,
      scheduledTime,
      duration = 30,
      chairNumber,
      appointmentType = 'CONSULTATION',
      priority = 'NORMAL',
      chiefComplaint,
      notes,
      isVirtual = false,
    } = body

    // Validate required fields
    if (!patientId || !doctorId || !scheduledDate || !scheduledTime) {
      return NextResponse.json(
        { error: await translateError('Patient, doctor, date, and time are required') },
        { status: 400 }
      )
    }

    // Validate time format (HH:MM)
    const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/
    if (!timeRegex.test(scheduledTime)) {
      return NextResponse.json(
        { error: await translateError('Invalid time format. Use HH:MM (24-hour format)') },
        { status: 400 }
      )
    }

    // Validate duration (between 5 and 480 minutes / 8 hours max)
    if (duration < 5 || duration > 480) {
      return NextResponse.json(
        { error: await translateError('Duration must be between 5 and 480 minutes') },
        { status: 400 }
      )
    }

    // Validate scheduled date is not in the past, by the clinic's calendar. An
    // earlier time today is fine: a walk-in may be entered after they arrive.
    const hospital = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { timezone: true },
    })
    const scheduledDay = String(scheduledDate).slice(0, 10)
    if (scheduledDay < clinicNow(hospital?.timezone).date) {
      return NextResponse.json(
        { error: await translateError('Cannot schedule appointments in the past') },
        { status: 400 }
      )
    }

    // Check if patient exists and belongs to this hospital
    const patient = await prisma.patient.findFirst({
      where: { id: patientId, hospitalId },
    })
    if (!patient) {
      return NextResponse.json(
        { error: await translateError('Patient not found') },
        { status: 404 }
      )
    }

    // Check if doctor exists and belongs to this hospital
    const doctor = await prisma.staff.findFirst({
      where: { id: doctorId, hospitalId },
    })
    if (!doctor) {
      return NextResponse.json({ error: await translateError('Doctor not found') }, { status: 404 })
    }

    // Check for conflicting appointments (same doctor, same time, same hospital)
    const appointmentDate = new Date(scheduledDate)
    const existingAppointment = await prisma.appointment.findFirst({
      where: {
        hospitalId,
        doctorId,
        scheduledDate: appointmentDate,
        scheduledTime,
        status: {
          notIn: ['CANCELLED', 'NO_SHOW', 'RESCHEDULED'],
        },
      },
    })

    if (existingAppointment) {
      return NextResponse.json(
        { error: await translateError('Doctor already has an appointment at this time') },
        { status: 409 }
      )
    }

    // Generate appointment number for this hospital
    const appointmentNo = await generateAppointmentNo(hospitalId)

    // Create appointment
    const appointment = await prisma.appointment.create({
      data: {
        appointmentNo,
        patientId,
        doctorId,
        hospitalId,
        scheduledDate: appointmentDate,
        scheduledTime,
        duration,
        chairNumber,
        appointmentType,
        priority,
        chiefComplaint,
        notes,
        isVirtual: !!isVirtual,
        status: 'SCHEDULED',
      },
      include: {
        patient: {
          select: {
            id: true,
            patientId: true,
            firstName: true,
            lastName: true,
            phone: true,
          },
        },
        doctor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    })

    // Auto-create video consultation for virtual appointments
    if (isVirtual) {
      try {
        const room = await createRoom()

        // Combine date + time into a scheduledAt DateTime
        const scheduledAt = clinicDateTime(scheduledDay, scheduledTime, hospital?.timezone)

        const consultation = await prisma.videoConsultation.create({
          data: {
            hospitalId,
            appointmentId: appointment.id,
            patientId,
            doctorId,
            roomUrl: room.roomUrl,
            roomName: room.roomName,
            scheduledAt,
          },
        })

        await prisma.appointment.update({
          where: { id: appointment.id },
          data: { videoConsultationId: consultation.id },
        })
      } catch (videoErr) {
        logger.error({ err: videoErr }, 'Failed to create video consultation:')
        // Appointment is still created — video setup can be retried
      }
    }

    return NextResponse.json(appointment, { status: 201 })
  } catch (error) {
    logger.error({ err: error }, 'Error creating appointment:')
    return NextResponse.json(
      { error: await translateError('Failed to create appointment') },
      { status: 500 }
    )
  }
}
