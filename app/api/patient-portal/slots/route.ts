import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requirePatientAuth } from '@/lib/patient-auth'
import { logger } from '@/lib/logger'
import { clinicNow } from '@/lib/clinic-time'
import { translateError } from '@/lib/i18n/api-messages'
import { clinicHoursOn, DEFAULT_CLINIC_HOURS, usableShift, weekdayOf } from '@/lib/working-hours'

/**
 * GET: Available slots for the patient's hospital.
 * Query: doctorId, date
 */
export async function GET(req: NextRequest) {
  const { error, patient } = await requirePatientAuth(req)
  if (error) return error

  try {
    const { searchParams } = new URL(req.url)
    const doctorId = searchParams.get('doctorId')
    const date = searchParams.get('date')
    const duration = parseInt(searchParams.get('duration') || '30')

    if (!doctorId || !date) {
      return NextResponse.json(
        { error: await translateError('doctorId and date are required') },
        { status: 400 }
      )
    }

    const hospitalId = patient!.hospitalId

    const hospital = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { workingHours: true, timezone: true },
    })

    const dateObj = new Date(date)
    const clinicHours = clinicHoursOn(hospital?.workingHours, dateObj)

    // Check holiday
    const holiday = await prisma.holiday.findFirst({
      where: { hospitalId, date: dateObj },
    })
    if (holiday) {
      return NextResponse.json({
        available: false,
        reason: `Holiday: ${holiday.name}`,
        slots: [],
      })
    }

    // Verify doctor
    const doctor = await prisma.staff.findFirst({
      where: { id: doctorId, hospitalId },
    })
    if (!doctor) {
      return NextResponse.json({ error: await translateError('Doctor not found') }, { status: 404 })
    }

    const dayOfWeek = weekdayOf(dateObj)
    const doctorShift = usableShift(
      await prisma.staffShift.findUnique({
        where: { staffId_dayOfWeek: { staffId: doctorId, dayOfWeek } },
      })
    )

    const existingAppointments = await prisma.appointment.findMany({
      where: {
        hospitalId,
        doctorId,
        scheduledDate: dateObj,
        status: { notIn: ['CANCELLED', 'NO_SHOW', 'RESCHEDULED'] },
      },
      select: { scheduledTime: true, duration: true },
    })

    // Closed that day, unless the doctor has a shift of their own.
    if (!clinicHours && !doctorShift) {
      return NextResponse.json({
        available: false,
        reason: await translateError('The clinic is closed on this day'),
        slots: [],
      })
    }
    const workingHours = clinicHours ?? DEFAULT_CLINIC_HOURS

    const slots: { time: string; available: boolean }[] = []

    const startHour = parseInt(
      doctorShift?.startTime?.split(':')[0] || workingHours.start.split(':')[0]
    )
    const startMin = parseInt(
      doctorShift?.startTime?.split(':')[1] || workingHours.start.split(':')[1]
    )
    const endHour = parseInt(doctorShift?.endTime?.split(':')[0] || workingHours.end.split(':')[0])
    const endMin = parseInt(doctorShift?.endTime?.split(':')[1] || workingHours.end.split(':')[1])
    const lunchStartHour = parseInt(workingHours.lunchStart.split(':')[0])
    const lunchStartMin = parseInt(workingHours.lunchStart.split(':')[1])
    const lunchEndHour = parseInt(workingHours.lunchEnd.split(':')[0])
    const lunchEndMin = parseInt(workingHours.lunchEnd.split(':')[1])

    const now = clinicNow(hospital?.timezone)
    let h = startHour
    let m = startMin

    while (h < endHour || (h === endHour && m < endMin)) {
      const timeStr = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`

      const isLunch =
        (h > lunchStartHour || (h === lunchStartHour && m >= lunchStartMin)) &&
        (h < lunchEndHour || (h === lunchEndHour && m < lunchEndMin))

      const isBooked = existingAppointments.some((apt) => {
        const [ah, am] = apt.scheduledTime.split(':').map(Number)
        const aptStart = ah * 60 + am
        const aptEnd = aptStart + apt.duration
        const slotStart = h * 60 + m
        const slotEnd = slotStart + duration
        return slotStart < aptEnd && slotEnd > aptStart
      })

      const isPast = date.slice(0, 10) === now.date && timeStr <= now.time

      slots.push({ time: timeStr, available: !isLunch && !isBooked && !isPast })

      m += 30
      if (m >= 60) {
        h += 1
        m = 0
      }
    }

    return NextResponse.json({ available: true, date, doctorId, slots })
  } catch (err: unknown) {
    logger.error({ err }, 'Portal slots error:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch slots') },
      { status: 500 }
    )
  }
}
