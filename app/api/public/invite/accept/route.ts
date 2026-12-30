import { NextResponse } from 'next/server'
import { z } from 'zod'
import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { StaffInviteStatus, Role } from '@/lib/generated/prisma/enums'
import { logger } from '@/lib/logger'
import { syncCredentialAccount } from '@/lib/auth-credentials'
import {
  PasswordPolicyError,
  assertPasswordAllowed,
  getPasswordPolicy,
} from '@/lib/password-policy.server'
import { translateError } from '@/lib/i18n/api-messages'
import { runWithCapabilityContext, runWithSystemContext } from '@/lib/audit-context'

const acceptInviteSchema = z.object({
  token: z.string().min(1, 'Token is required'),
  // Checked against the clinic's password rules once the invite is found.
  password: z.string().min(1, 'Password is required'),
  phone: z.string().min(10, 'Phone number must be at least 10 digits'),
})

// Accept an invite and create user account
export async function POST(request: Request) {
  try {
    const body = await request.json()
    const validated = acceptInviteSchema.safeParse(body)

    if (!validated.success) {
      return NextResponse.json(
        { error: await translateError('Validation failed'), details: validated.error.flatten() },
        { status: 400 }
      )
    }

    const { token, password, phone } = validated.data

    // Resolve the invite by its secret token, then pin the rest of the
    // workflow to the clinic the invite belongs to.
    const invite = await runWithSystemContext({ reason: 'capability-lookup' }, () =>
      prisma.staffInvite.findUnique({
        where: { token },
        include: {
          hospital: {
            select: { id: true, name: true, isActive: true },
          },
        },
      })
    )

    if (!invite) {
      return NextResponse.json(
        { error: await translateError('Invalid invite token') },
        { status: 400 }
      )
    }

    if (invite.status !== StaffInviteStatus.PENDING) {
      return NextResponse.json(
        { error: await translateError('This invite has already been used or cancelled') },
        { status: 400 }
      )
    }

    if (new Date() > invite.expiresAt) {
      await runWithCapabilityContext(
        { capability: 'staff-invite', hospitalId: invite.hospitalId },
        () =>
          prisma.staffInvite.update({
            where: { id: invite.id },
            data: { status: StaffInviteStatus.EXPIRED },
          })
      )
      return NextResponse.json(
        { error: await translateError('This invite has expired. Please ask for a new invite.') },
        { status: 400 }
      )
    }

    if (!invite.hospital.isActive) {
      return NextResponse.json(
        { error: await translateError('This hospital account is no longer active') },
        { status: 400 }
      )
    }

    // Check if email already exists (User is globally unique by email).
    const existingUser = await runWithSystemContext({ reason: 'user-lookup' }, () =>
      prisma.user.findUnique({
        where: { email: invite.email },
      })
    )

    if (existingUser) {
      return NextResponse.json(
        { error: await translateError('An account with this email already exists') },
        { status: 409 }
      )
    }

    // The clinic's password rules (Settings → Security).
    try {
      await runWithCapabilityContext(
        { capability: 'staff-invite', hospitalId: invite.hospitalId },
        () => assertPasswordAllowed(invite.hospitalId, password)
      )
    } catch (err) {
      if (err instanceof PasswordPolicyError) {
        return NextResponse.json(
          { error: await translateError(err.message), code: err.code },
          { status: 400 }
        )
      }
      throw err
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10)

    await runWithCapabilityContext(
      { capability: 'staff-invite', hospitalId: invite.hospitalId },
      async () => {
        const staffCount = await prisma.staff.count({
          where: { hospitalId: invite.hospitalId },
        })
        const nextEmployeeId = `EMP${String(staffCount + 1).padStart(3, '0')}`

        // Create user and staff in a transaction
        await prisma.$transaction(async (tx) => {
          // Create the user
          const user = await tx.user.create({
            data: {
              email: invite.email,
              name: invite.name ?? invite.email.split('@')[0],
              password: hashedPassword,
              phone,
              role: invite.role as Role,
              isActive: true,
              isHospitalAdmin: false,
              hospitalId: invite.hospitalId,
              staff: {
                create: {
                  employeeId: nextEmployeeId,
                  firstName: (invite.name ?? invite.email.split('@')[0]).split(' ')[0],
                  lastName: (invite.name ?? '').split(' ').slice(1).join(' ') || '',
                  email: invite.email,
                  phone,
                  hospitalId: invite.hospitalId,
                },
              },
            },
          })
          await syncCredentialAccount(tx, user.id, hashedPassword)

          // Mark invite as accepted
          await tx.staffInvite.update({
            where: { id: invite.id },
            data: { status: StaffInviteStatus.ACCEPTED },
          })

          return user
        })
      }
    )

    return NextResponse.json({
      success: true,
      message: 'Account created successfully. You can now log in.',
      hospitalName: invite.hospital.name,
    })
  } catch (error) {
    logger.error({ err: error }, 'Accept invite error:')
    return NextResponse.json(
      { error: await translateError('An error occurred. Please try again.') },
      { status: 500 }
    )
  }
}

// GET endpoint to validate token and get invite details
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('token')

    if (!token) {
      return NextResponse.json(
        { error: await translateError('Token is required') },
        { status: 400 }
      )
    }

    const invite = await runWithSystemContext({ reason: 'capability-lookup' }, () =>
      prisma.staffInvite.findUnique({
        where: { token },
        include: {
          hospital: {
            select: { name: true, isActive: true },
          },
        },
      })
    )

    if (!invite) {
      return NextResponse.json(
        { valid: false, error: await translateError('Invalid invite token') },
        { status: 400 }
      )
    }

    if (invite.status !== StaffInviteStatus.PENDING) {
      return NextResponse.json(
        {
          valid: false,
          error: await translateError('This invite has already been used or cancelled'),
        },
        { status: 400 }
      )
    }

    if (new Date() > invite.expiresAt) {
      return NextResponse.json(
        { valid: false, error: await translateError('This invite has expired') },
        { status: 400 }
      )
    }

    if (!invite.hospital.isActive) {
      return NextResponse.json(
        { valid: false, error: await translateError('This hospital account is no longer active') },
        { status: 400 }
      )
    }

    const passwordPolicy = await runWithCapabilityContext(
      { capability: 'staff-invite', hospitalId: invite.hospitalId },
      () => getPasswordPolicy(invite.hospitalId)
    )

    return NextResponse.json({
      valid: true,
      invite: {
        email: invite.email,
        name: invite.name,
        role: invite.role,
        hospitalName: invite.hospital.name,
        expiresAt: invite.expiresAt,
      },
      passwordPolicy,
    })
  } catch (error) {
    logger.error({ err: error }, 'Validate invite error:')
    return NextResponse.json(
      { error: await translateError('An error occurred. Please try again.') },
      { status: 500 }
    )
  }
}
