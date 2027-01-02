import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { hashPassword } from '@/lib/password-hash'
import { logger } from '@/lib/logger'
import { syncCredentialAccount } from '@/lib/auth-credentials'
import { PasswordPolicyError, assertPasswordAllowed } from '@/lib/password-policy.server'
import { redactStaff } from '@/lib/staff-privacy'
import { translateError } from '@/lib/i18n/api-messages'

// GET - Get single staff member details
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    const found = await prisma.staff.findUnique({
      where: { id, hospitalId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            role: true,
            isActive: true,
            createdAt: true,
          },
        },
        shifts: {
          orderBy: { dayOfWeek: 'asc' },
        },
      },
    })

    if (!found) {
      return NextResponse.json({ error: await translateError('Staff not found') }, { status: 404 })
    }

    // Counted for this person alone: as a `_count` in the query above, MySQL
    // would first count everyone's appointments, treatments and prescriptions.
    const ofDoctor = { where: { doctorId: found.id } }
    const [appointments, treatments, prescriptions] = await Promise.all([
      prisma.appointment.count(ofDoctor),
      prisma.treatment.count(ofDoctor),
      prisma.prescription.count(ofDoctor),
    ])
    const staff = { ...found, _count: { appointments, treatments, prescriptions } }

    const canSeeAll = session?.user.role === 'ADMIN' || staff.userId === session?.user.id
    return NextResponse.json(canSeeAll ? staff : redactStaff(staff))
  } catch (error) {
    logger.error({ err: error }, 'Error fetching staff:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch staff details') },
      { status: 500 }
    )
  }
}

// PATCH - Update staff member
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    // Only admin can update staff
    if (session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: await translateError('Forbidden') }, { status: 403 })
    }

    const { id } = await params
    const body = await request.json()

    const existingStaff = await prisma.staff.findUnique({
      where: { id, hospitalId },
      include: { user: true },
    })

    if (!existingStaff) {
      return NextResponse.json({ error: await translateError('Staff not found') }, { status: 404 })
    }

    const {
      firstName,
      lastName,
      phone,
      alternatePhone,
      dateOfBirth,
      gender,
      address,
      city,
      state,
      pincode,
      aadharNumber,
      panNumber,
      qualification,
      specialization,
      licenseNumber,
      salary,
      bankAccountNo,
      bankIfsc,
      emergencyContact,
      emergencyPhone,
      isActive,
      role,
      newPassword,
    } = body

    if (newPassword) {
      // The clinic's password rules (Settings → Security).
      try {
        await assertPasswordAllowed(hospitalId, newPassword)
      } catch (err) {
        if (err instanceof PasswordPolicyError) {
          return NextResponse.json(
            { error: await translateError(err.message), code: err.code },
            { status: 400 }
          )
        }
        throw err
      }
    }

    // Update in transaction
    const result = await prisma.$transaction(async (tx) => {
      // Update user if role or password changed
      if (role || newPassword || isActive !== undefined) {
        const userUpdateData: any = {}

        if (role) userUpdateData.role = role
        if (isActive !== undefined) userUpdateData.isActive = isActive
        if (newPassword) {
          userUpdateData.password = await hashPassword(newPassword)
          // A password an admin sets for someone else only gets them in once:
          // they're asked for their own at their next sign-in.
          userUpdateData.mustChangePassword = existingStaff.userId !== session.user.id
        }
        if (firstName || lastName) {
          userUpdateData.name = `${firstName || existingStaff.firstName} ${lastName || existingStaff.lastName}`
        }

        await tx.user.update({
          where: { id: existingStaff.userId },
          data: userUpdateData,
        })
        if (userUpdateData.password) {
          await syncCredentialAccount(tx, existingStaff.userId, userUpdateData.password)
        }
        // Deactivation and an admin password reset both end the user's web
        // sessions. Sign-in already refuses inactive users; this stops the
        // ones that are signed in now (after the 5-minute session cookie cache).
        if (isActive === false || userUpdateData.password) {
          await tx.baSession.deleteMany({ where: { userId: existingStaff.userId } })
        }
      }

      // Update staff profile
      const updatedStaff = await tx.staff.update({
        where: { id },
        data: {
          ...(firstName && { firstName }),
          ...(lastName && { lastName }),
          ...(phone && { phone }),
          ...(alternatePhone !== undefined && { alternatePhone }),
          ...(dateOfBirth && { dateOfBirth: new Date(dateOfBirth) }),
          ...(gender && { gender }),
          ...(address !== undefined && { address }),
          ...(city !== undefined && { city }),
          ...(state !== undefined && { state }),
          ...(pincode !== undefined && { pincode }),
          ...(aadharNumber !== undefined && { aadharNumber }),
          ...(panNumber !== undefined && { panNumber }),
          ...(qualification !== undefined && { qualification }),
          ...(specialization !== undefined && { specialization }),
          ...(licenseNumber !== undefined && { licenseNumber }),
          ...(salary !== undefined && { salary: salary ? parseFloat(salary) : null }),
          ...(bankAccountNo !== undefined && { bankAccountNo }),
          ...(bankIfsc !== undefined && { bankIfsc }),
          ...(emergencyContact !== undefined && { emergencyContact }),
          ...(emergencyPhone !== undefined && { emergencyPhone }),
          ...(isActive !== undefined && { isActive }),
        },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              role: true,
              isActive: true,
            },
          },
        },
      })

      return updatedStaff
    })

    return NextResponse.json(result)
  } catch (error) {
    logger.error({ err: error }, 'Error updating staff:')
    return NextResponse.json(
      { error: await translateError('Failed to update staff member') },
      { status: 500 }
    )
  }
}

// DELETE - Deactivate staff member (soft delete)
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    // Only admin can delete staff
    if (session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: await translateError('Forbidden') }, { status: 403 })
    }

    const { id } = await params

    const staff = await prisma.staff.findUnique({
      where: { id, hospitalId },
      include: { user: true },
    })

    if (!staff) {
      return NextResponse.json({ error: await translateError('Staff not found') }, { status: 404 })
    }

    // Soft delete - deactivate both user and staff
    await prisma.$transaction([
      prisma.user.update({
        where: { id: staff.userId },
        data: { isActive: false },
      }),
      prisma.staff.update({
        where: { id },
        data: { isActive: false },
      }),
      prisma.baSession.deleteMany({ where: { userId: staff.userId } }),
    ])

    return NextResponse.json({ message: 'Staff member deactivated successfully' })
  } catch (error) {
    logger.error({ err: error }, 'Error deactivating staff:')
    return NextResponse.json(
      { error: await translateError('Failed to deactivate staff member') },
      { status: 500 }
    )
  }
}
