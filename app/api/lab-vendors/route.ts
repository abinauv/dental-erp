import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { listLimit } from '@/lib/list-limit'

// GET - Fetch all lab vendors
export async function GET(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'DOCTOR', 'LAB_TECH'])

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const searchParams = request.nextUrl.searchParams
    const search = searchParams.get('search') || ''
    const status = searchParams.get('status') || 'all'
    const page = parseInt(searchParams.get('page') || '1')
    const limit = listLimit(searchParams, 20)
    const skip = (page - 1) * limit

    // Build where clause
    const where: any = { hospitalId }

    // Add search filter
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { contactPerson: { contains: search } },
        { phone: { contains: search } },
      ]
    }

    // Add status filter
    if (status !== 'all') {
      where.isActive = status === 'active'
    }

    // Get total count
    const total = await prisma.labVendor.count({ where })

    // Fetch vendors
    const vendors = await prisma.labVendor.findMany({
      where,
      orderBy: {
        name: 'asc',
      },
      skip,
      take: limit,
    })

    return NextResponse.json({
      success: true,
      data: vendors,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Error fetching lab vendors:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch lab vendors') },
      { status: 500 }
    )
  }
}

// POST - Create new lab vendor
export async function POST(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'DOCTOR', 'LAB_TECH'])

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await request.json()
    const {
      name,
      contactPerson,
      phone,
      email,
      address,
      specializations,
      avgTurnaround = 7,
      rating = 0,
      isActive = true,
    } = body

    // Validation
    if (!name || !phone) {
      return NextResponse.json(
        { error: await translateError('Missing required fields: name, phone') },
        { status: 400 }
      )
    }

    // Create lab vendor
    const vendor = await prisma.labVendor.create({
      data: {
        hospitalId,
        name,
        contactPerson: contactPerson || null,
        phone,
        email: email || null,
        address: address || null,
        specializations: specializations || null,
        avgTurnaround: avgTurnaround || null,
        rating: rating || null,
        isActive,
      },
    })

    return NextResponse.json(
      {
        success: true,
        data: vendor,
        message: 'Lab vendor created successfully',
      },
      { status: 201 }
    )
  } catch (error: any) {
    logger.error({ err: error }, 'Error creating lab vendor:')
    return NextResponse.json(
      { error: await translateError('Failed to create lab vendor') },
      { status: 500 }
    )
  }
}
