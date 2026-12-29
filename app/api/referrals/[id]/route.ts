import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// PUT - Update referral (mark converted, give reward, etc.)
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    if (!['ADMIN', 'RECEPTIONIST'].includes(session.user.role)) {
      return NextResponse.json({ error: await translateError('Not authorized') }, { status: 403 })
    }

    const { id } = await params
    const body = await request.json()

    const existing = await prisma.referral.findUnique({ where: { id } })
    if (!existing || existing.hospitalId !== hospitalId) {
      return NextResponse.json(
        { error: await translateError('Referral not found') },
        { status: 404 }
      )
    }

    const updateData: any = {}

    if (body.status) {
      updateData.status = body.status
      if (body.status === 'CONVERTED') {
        updateData.convertedAt = new Date()
      }
      if (body.status === 'REWARDED') {
        updateData.rewardGiven = true
        updateData.rewardGivenAt = new Date()
      }
    }

    if (body.referredPatientId !== undefined) updateData.referredPatientId = body.referredPatientId
    if (body.rewardType !== undefined) updateData.rewardType = body.rewardType
    if (body.rewardValue !== undefined) updateData.rewardValue = body.rewardValue

    if (body.status === 'REWARDED') {
      if (existing.rewardGiven) {
        return NextResponse.json(existing)
      }

      const rewardType = body.rewardType ?? existing.rewardType
      const rewardValue = Number(body.rewardValue ?? existing.rewardValue)
      if (rewardType === 'POINTS' && (!Number.isSafeInteger(rewardValue) || rewardValue <= 0)) {
        return NextResponse.json(
          { error: await translateError('Valid points reward is required') },
          { status: 400 }
        )
      }

      updateData.rewardGiven = true
      updateData.rewardGivenAt = new Date()

      const referral = await prisma.$transaction(async (tx) => {
        const claimed = await tx.referral.updateMany({
          where: { id, hospitalId, rewardGiven: false },
          data: updateData,
        })

        if (claimed.count > 0 && rewardType === 'POINTS') {
          await tx.loyaltyTransaction.create({
            data: {
              hospitalId,
              patientId: existing.referrerPatientId,
              points: rewardValue,
              type: 'REFERRAL',
              description: 'Referral reward',
              referenceId: id,
            },
          })
        }

        return tx.referral.findUnique({ where: { id } })
      })

      if (!referral) {
        return NextResponse.json(
          { error: await translateError('Referral not found') },
          { status: 404 }
        )
      }

      return NextResponse.json(referral)
    }

    const referral = await prisma.referral.update({
      where: { id },
      data: updateData,
    })

    return NextResponse.json(referral)
  } catch (err) {
    logger.error({ err }, 'Error updating referral:')
    return NextResponse.json(
      { error: await translateError('Failed to update referral') },
      { status: 500 }
    )
  }
}
