import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { clinicHoursOn, DEFAULT_CLINIC_HOURS, weekdayOf } from '@/lib/working-hours'
import { formatDateInTimezone, formatTimeInTimezone } from '@/lib/appointment-utils'

// GET - Get available time slots for a doctor on a specific date
export async function GET(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { searchParams } = new URL(request.url)
    const doctorId = searchParams.get('doctorId')
    const date = searchParams.get('date')
    const duration = parseInt(searchParams.get('duration') || '30')

    if (!doctorId || !date) {
      return NextResponse.json(
        { error: await translateError('Doctor ID and date are required') },
        { status: 400 }
      )
    }

    // Get hospital working hours (default 9 AM to 9 PM)
    const hospital = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { workingHours: true, timezone: true },
    })
    const timezone = hospital?.timezone || 'Asia/Kolkata'

    // Check if it's a holiday for this hospital
    const dateObj = new Date(date)
    const clinicHours = clinicHoursOn(hospital?.workingHours, dateObj)
    const holiday = await prisma.holiday.findFirst({
      where: {
        hospitalId,
        date: dateObj,
      },
    })

    if (holiday) {
      return NextResponse.json({
        available: false,
        reason: `Holiday: ${holiday.name}`,
        slots: [],
      })
    }

    // Verify doctor belongs to this hospital
    const doctor = await prisma.staff.findFirst({
      where: { id: doctorId, hospitalId },
    })

    if (!doctor) {
      return NextResponse.json({ error: await translateError('Doctor not found') }, { status: 404 })
    }

    // Get doctor's shift for the day of week
    const dayOfWeek = weekdayOf(dateObj)
    const doctorShift = await prisma.staffShift.findUnique({
      where: {
        staffId_dayOfWeek: {
          staffId: doctorId,
          dayOfWeek,
        },
      },
    })

    // Get existing appointments for the doctor on this date
    const existingAppointments = await prisma.appointment.findMany({
      where: {
        hospitalId,
        doctorId,
        scheduledDate: dateObj,
        status: {
          notIn: ['CANCELLED', 'NO_SHOW', 'RESCHEDULED'],
        },
      },
      select: {
        scheduledTime: true,
        duration: true,
      },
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

    // Generate all possible slots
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

    // Generate slots in 30-minute intervals
    let currentHour = startHour
    let currentMin = startMin

    while (currentHour < endHour || (currentHour === endHour && currentMin < endMin)) {
      const timeStr = `${String(currentHour).padStart(2, '0')}:${String(currentMin).padStart(2, '0')}`

      // Check if slot is during lunch break
      const isLunchTime =
        (currentHour > lunchStartHour ||
          (currentHour === lunchStartHour && currentMin >= lunchStartMin)) &&
        (currentHour < lunchEndHour || (currentHour === lunchEndHour && currentMin < lunchEndMin))

      // Check if slot overlaps with existing appointments
      const isBooked = existingAppointments.some((apt) => {
        const aptStartParts = apt.scheduledTime.split(':').map(Number)
        const aptStartMins = aptStartParts[0] * 60 + aptStartParts[1]
        const aptEndMins = aptStartMins + apt.duration

        const slotStartMins = currentHour * 60 + currentMin
        const slotEndMins = slotStartMins + duration

        // Check for overlap
        return slotStartMins < aptEndMins && slotEndMins > aptStartMins
      })

      // Check if slot is in the past (for today)
      const now = new Date()
      const isToday = date === formatDateInTimezone(now, timezone)
      const isPast = isToday && timeStr <= formatTimeInTimezone(now, timezone)

      slots.push({
        time: timeStr,
        available: !isLunchTime && !isBooked && !isPast,
      })

      // Increment by 30 minutes
      currentMin += 30
      if (currentMin >= 60) {
        currentHour += 1
        currentMin = 0
      }
    }

    return NextResponse.json({
      available: true,
      date,
      doctorId,
      slots,
      workingHours: doctorShift
        ? {
            start: doctorShift.startTime,
            end: doctorShift.endTime,
          }
        : workingHours,
    })
  } catch (error) {
    logger.error({ err: error }, 'Error fetching time slots:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch time slots') },
      { status: 500 }
    )
  }
}
