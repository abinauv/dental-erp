import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { listLimit } from '@/lib/list-limit'

const MAX_LEAVE_MS = 366 * 24 * 60 * 60 * 1000

// GET - Get leave requests with filters
export async function GET(request: NextRequest) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { searchParams } = new URL(request.url)
    const staffId = searchParams.get('staffId')
    const status = searchParams.get('status')
    const leaveType = searchParams.get('leaveType')
    const startDate = searchParams.get('startDate')
    const endDate = searchParams.get('endDate')
    const page = parseInt(searchParams.get('page') || '1')
    const limit = listLimit(searchParams, 20)

    const skip = (page - 1) * limit

    const where: any = {
      staff: { hospitalId },
    }

    if (session.user.role === 'ADMIN' && staffId) {
      where.staffId = staffId
    } else if (session.user.role !== 'ADMIN') {
      where.staffId = session.user.staffId || '__no_staff__'
    }

    if (status && status !== 'all') {
      where.status = status
    }

    if (leaveType && leaveType !== 'all') {
      where.leaveType = leaveType
    }

    if (startDate || endDate) {
      where.OR = []
      if (startDate && endDate) {
        // Find leaves that overlap with the date range
        where.OR.push({
          AND: [
            { startDate: { lte: new Date(endDate) } },
            { endDate: { gte: new Date(startDate) } },
          ],
        })
      } else if (startDate) {
        where.OR.push({ endDate: { gte: new Date(startDate) } })
      } else if (endDate) {
        where.OR.push({ startDate: { lte: new Date(endDate) } })
      }
    }

    const [leaves, total] = await Promise.all([
      prisma.leave.findMany({
        where,
        include: {
          staff: {
            select: {
              id: true,
              employeeId: true,
              firstName: true,
              lastName: true,
              user: {
                select: {
                  role: true,
                },
              },
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: limit,
      }),
      prisma.leave.count({ where }),
    ])

    return NextResponse.json({
      leaves,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    })
  } catch (error) {
    logger.error({ err: error }, 'Error fetching leaves:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch leave requests') },
      { status: 500 }
    )
  }
}

// POST - Create a leave request
export async function POST(request: NextRequest) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await request.json()
    const { staffId, leaveType, startDate, endDate, reason } = body

    if (!staffId || !leaveType || !startDate || !endDate) {
      return NextResponse.json(
        {
          error: await translateError(
            'Missing required fields: staffId, leaveType, startDate, endDate'
          ),
        },
        { status: 400 }
      )
    }

    if (session.user.role !== 'ADMIN' && staffId !== session.user.staffId) {
      return NextResponse.json({ error: await translateError('Forbidden') }, { status: 403 })
    }

    // Verify staff belongs to the same hospital
    const staffMember = await prisma.staff.findFirst({
      where: { id: staffId, hospitalId },
    })
    if (!staffMember) {
      return NextResponse.json({ error: await translateError('Staff not found') }, { status: 404 })
    }

    const start = new Date(startDate)
    const end = new Date(endDate)

    if (end < start) {
      return NextResponse.json(
        { error: await translateError('End date must be after start date') },
        { status: 400 }
      )
    }

    // Approving a leave writes one attendance row per day.
    if (!(end.getTime() - start.getTime() <= MAX_LEAVE_MS)) {
      return NextResponse.json(
        { error: await translateError('A leave request can cover at most one year') },
        { status: 400 }
      )
    }

    // Check for overlapping leaves
    const existingLeave = await prisma.leave.findFirst({
      where: {
        staffId,
        status: { in: ['PENDING', 'APPROVED'] },
        OR: [
          {
            AND: [{ startDate: { lte: end } }, { endDate: { gte: start } }],
          },
        ],
      },
    })

    if (existingLeave) {
      return NextResponse.json(
        { error: await translateError('There is already a leave request for these dates') },
        { status: 400 }
      )
    }

    const leave = await prisma.leave.create({
      data: {
        hospitalId,
        staffId,
        leaveType,
        startDate: start,
        endDate: end,
        reason,
        status: 'PENDING',
      },
      include: {
        staff: {
          select: {
            employeeId: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    })

    return NextResponse.json(leave, { status: 201 })
  } catch (error) {
    logger.error({ err: error }, 'Error creating leave:')
    return NextResponse.json(
      { error: await translateError('Failed to create leave request') },
      { status: 500 }
    )
  }
}
