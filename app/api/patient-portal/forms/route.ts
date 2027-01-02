import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requirePatientAuth } from '@/lib/patient-auth'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { signatureImage } from '@/lib/file-safety'
import { clientAddress } from '@/lib/trusted-proxies'

// GET: List pending/completed forms for the patient
export async function GET(req: NextRequest) {
  const { error, patient } = await requirePatientAuth(req)
  if (error) return error

  try {
    const hospitalId = patient!.hospitalId
    const patientId = patient!.id

    // Get forms assigned to this patient or their appointments
    const submissions = await prisma.formSubmission.findMany({
      where: {
        hospitalId,
        patientId,
      },
      include: {
        template: {
          select: { id: true, name: true, type: true, description: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    // Get active templates available for this hospital (for new submissions)
    const availableTemplates = await prisma.formTemplate.findMany({
      where: {
        hospitalId,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        type: true,
        description: true,
      },
      orderBy: { name: 'asc' },
    })

    return NextResponse.json({ submissions, availableTemplates })
  } catch (err) {
    logger.error({ err }, 'Patient forms error:')
    return NextResponse.json(
      { error: await translateError('Failed to load forms') },
      { status: 500 }
    )
  }
}

// POST: Submit a form
export async function POST(req: NextRequest) {
  const { error, patient } = await requirePatientAuth(req)
  if (error) return error

  try {
    const body = await req.json()
    const { templateId, data, signature, appointmentId } = body

    if (typeof templateId !== 'string' || !templateId) {
      return NextResponse.json(
        { error: await translateError('templateId is required') },
        { status: 400 }
      )
    }

    if (signature && !signatureImage(signature)) {
      return NextResponse.json(
        { error: await translateError('The signature is not a valid image') },
        { status: 400 }
      )
    }

    const hospitalId = patient!.hospitalId
    const patientId = patient!.id

    // Verify template belongs to patient's hospital
    const template = await prisma.formTemplate.findFirst({
      where: { id: templateId, hospitalId, isActive: true },
    })
    if (!template) {
      return NextResponse.json(
        { error: await translateError('Form template not found') },
        { status: 404 }
      )
    }

    // The appointment must be this patient's own.
    const appointment =
      typeof appointmentId === 'string' && appointmentId
        ? await prisma.appointment.findFirst({
            where: { id: appointmentId, hospitalId, patientId },
            select: { id: true },
          })
        : null

    const submission = await prisma.formSubmission.create({
      data: {
        hospitalId,
        templateId,
        patientId,
        appointmentId: appointment?.id ?? null,
        data: data || {},
        signature: signature || null,
        signedAt: signature ? new Date() : null,
        ipAddress: clientAddress(req.headers) ?? 'unknown',
      },
    })

    return NextResponse.json({ submission }, { status: 201 })
  } catch (err) {
    logger.error({ err }, 'Patient form submit error:')
    return NextResponse.json(
      { error: await translateError('Failed to submit form') },
      { status: 500 }
    )
  }
}
