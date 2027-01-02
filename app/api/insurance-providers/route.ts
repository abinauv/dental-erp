import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { providerForResponse } from '@/lib/insurance-provider'

// Reception picks an insurer for a patient's policy from this list, without the
// clinic's sign-in at the insurer.
export async function GET(req: NextRequest) {
  const { error, hospitalId, user } = await requireAuthAndRole([
    'ADMIN',
    'ACCOUNTANT',
    'RECEPTIONIST',
  ])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  const { searchParams } = new URL(req.url)
  const search = searchParams.get('search')?.trim() || ''
  const activeOnly = searchParams.get('activeOnly') === 'true'

  const where: any = { hospitalId }
  if (activeOnly) where.isActive = true
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { code: { contains: search } },
      { contactEmail: { contains: search } },
    ]
  }

  const providers = await prisma.insuranceProviderMaster.findMany({
    where,
    include: {
      _count: { select: { policies: true } },
    },
    orderBy: { name: 'asc' },
  })

  const shown = providers.map(providerForResponse)
  return NextResponse.json(
    user.role === 'RECEPTIONIST'
      ? shown.map(({ portalUsername: _login, hasPortalPassword: _saved, ...insurer }) => insurer)
      : shown
  )
}

export async function POST(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await req.json()
    const {
      name,
      code,
      contactPhone,
      contactEmail,
      website,
      claimSubmissionUrl,
      portalUsername,
      portalPassword,
    } = body

    if (!name?.trim()) {
      return NextResponse.json(
        { error: await translateError('Provider name is required') },
        { status: 400 }
      )
    }

    const provider = await prisma.insuranceProviderMaster.create({
      data: {
        hospitalId,
        name: name.trim(),
        code: code?.trim() || null,
        contactPhone: contactPhone?.trim() || null,
        contactEmail: contactEmail?.trim() || null,
        website: website?.trim() || null,
        claimSubmissionUrl: claimSubmissionUrl?.trim() || null,
        portalUsername: portalUsername?.trim() || null,
        portalPassword: portalPassword?.trim() || null,
      },
    })

    return NextResponse.json(providerForResponse(provider), { status: 201 })
  } catch (err: any) {
    if (err?.code === 'P2002') {
      return NextResponse.json(
        { error: await translateError('A provider with this name already exists') },
        { status: 409 }
      )
    }
    logger.error({ err }, 'Create insurance provider error:')
    return NextResponse.json(
      { error: await translateError('Failed to create provider') },
      { status: 500 }
    )
  }
}
