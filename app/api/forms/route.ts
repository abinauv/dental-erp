import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { listLimit } from '@/lib/list-limit'
import { signatureImage } from '@/lib/file-safety'
import { medicalAccess } from '@/lib/medical-history'

// GET: List form submissions for the hospital (staff view). What patients write in
// them is medical: the other roles see that a form is there, and not its content.
export async function GET(req: NextRequest) {
  const { error, user, hospitalId } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { searchParams } = new URL(req.url)
    const patientId = searchParams.get('patientId')
    const appointmentId = searchParams.get('appointmentId')
    const templateId = searchParams.get('templateId')
    const status = searchParams.get('status')
    const page = parseInt(searchParams.get('page') || '1')
    const limit = listLimit(searchParams, 20)

    const where: any = { hospitalId }
    if (patientId) where.patientId = patientId
    if (appointmentId) where.appointmentId = appointmentId
    if (templateId) where.templateId = templateId
    if (status) where.status = status

    const [submissions, total] = await Promise.all([
      prisma.formSubmission.findMany({
        where,
        include: {
          template: { select: { name: true, type: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.formSubmission.count({ where }),
    ])

    const contentShown = medicalAccess(user.role) === 'full'
    return NextResponse.json({
      contentShown,
      submissions: contentShown
        ? submissions
        : submissions.map(
            ({ data: _data, signature: _signature, reviewNotes: _notes, ...form }) => form
          ),
      total,
      page,
      totalPages: Math.ceil(total / limit),
    })
  } catch (err) {
    logger.error({ err }, 'List submissions error:')
    return NextResponse.json(
      { error: await translateError('Failed to list submissions') },
      { status: 500 }
    )
  }
}

// POST: Create a submission (staff creates on behalf of patient, or assigns form)
export async function POST(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole()
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await req.json()
    const { templateId, patientId, appointmentId, data, signature } = body

    if (!templateId) {
      return NextResponse.json(
        { error: await translateError('templateId is required') },
        { status: 400 }
      )
    }

    const template = await prisma.formTemplate.findFirst({
      where: { id: templateId, hospitalId },
    })
    if (!template) {
      return NextResponse.json(
        { error: await translateError('Template not found') },
        { status: 404 }
      )
    }

    if (signature && !signatureImage(signature)) {
      return NextResponse.json(
        { error: await translateError('The signature is not a valid image') },
        { status: 400 }
      )
    }

    // Both must be this clinic's, and the appointment that patient's.
    const patient = patientId
      ? await prisma.patient.findFirst({
          where: { id: String(patientId), hospitalId },
          select: { id: true },
        })
      : null
    if (patientId && !patient) {
      return NextResponse.json(
        { error: await translateError('Patient not found') },
        { status: 404 }
      )
    }
    const appointment = appointmentId
      ? await prisma.appointment.findFirst({
          where: {
            id: String(appointmentId),
            hospitalId,
            ...(patient && { patientId: patient.id }),
          },
          select: { id: true },
        })
      : null
    if (appointmentId && !appointment) {
      return NextResponse.json(
        { error: await translateError('Appointment not found') },
        { status: 404 }
      )
    }

    const submission = await prisma.formSubmission.create({
      data: {
        hospitalId,
        templateId,
        patientId: patient?.id ?? null,
        appointmentId: appointment?.id ?? null,
        data: data || {},
        signature: signature || null,
        signedAt: signature ? new Date() : null,
      },
    })

    return NextResponse.json({ submission }, { status: 201 })
  } catch (err) {
    logger.error({ err }, 'Create submission error:')
    return NextResponse.json(
      { error: await translateError('Failed to create submission') },
      { status: 500 }
    )
  }
}
