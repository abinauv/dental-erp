import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requirePatientAuth } from '@/lib/patient-auth'
import { randomUUID } from 'crypto'
import { buildStorageKey, getStorage } from '@/lib/storage'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { PHOTO_KINDS, checkUpload, originalNameFor } from '@/lib/file-safety'

/**
 * POST /api/patient-portal/upload-photo
 * Patient uploads an intraoral/dental photo for triage.
 * Stores as a Document of type PHOTO, notifies doctor.
 */
export async function POST(req: NextRequest) {
  const { error, patient } = await requirePatientAuth(req)
  if (error) return error

  try {
    const formData = await req.formData()
    const file = formData.get('file') as File | null
    const textField = (name: string, max: number) => {
      const value = formData.get(name)
      return typeof value === 'string' ? value.trim().slice(0, max) || null : null
    }
    const description = textField('description', 120)
    const category = textField('category', 30) // e.g. "pain", "swelling", "bleeding", "other"

    if (!file) {
      return NextResponse.json({ error: await translateError('No file provided') }, { status: 400 })
    }

    // Max 10MB
    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json(
        { error: await translateError('File size must be under 10MB') },
        { status: 400 }
      )
    }

    // What the file is, from its content rather than what the browser says.
    const bytes = Buffer.from(await file.arrayBuffer())
    const kind = checkUpload(bytes, PHOTO_KINDS)
    if (!kind) {
      return NextResponse.json(
        { error: await translateError('Only JPEG, PNG, and WebP images are accepted') },
        { status: 400 }
      )
    }

    // Save file. This route already wrote a tenant-prefixed relative path, so
    // its stored value is unchanged by the storage refactor — what changed is
    // that the rest of the app now understands that shape. Downloading or
    // permanently deleting one of these previously failed, because both of
    // those paths assumed the `/uploads` prefix that only staff uploads had.
    const fileName = `${randomUUID()}${kind.ext}`
    const key = buildStorageKey(patient!.hospitalId, 'patients', patient!.id, 'triage', fileName)

    await getStorage().put(key, bytes, { contentType: kind.type })

    // Create Document record
    const fullDescription = [category ? `Triage category: ${category}` : null, description]
      .filter(Boolean)
      .join(' — ')

    // On failure, drop the bytes again rather than leaving a file with no row
    // pointing at it — see the same guard in the staff upload route.
    let document
    try {
      document = await prisma.document.create({
        data: {
          hospitalId: patient!.hospitalId,
          patientId: patient!.id,
          fileName,
          originalName: originalNameFor(file.name, kind),
          fileType: kind.type,
          fileSize: file.size,
          filePath: key,
          documentType: 'PHOTO',
          description: fullDescription || 'Patient-uploaded triage photo',
          uploadedBy: `patient:${patient!.id}`,
        },
      })
    } catch (err) {
      await getStorage()
        .delete(key)
        .catch(() => {})
      throw err
    }

    // Notify doctor(s) — find any active doctor for the hospital
    const doctors = await prisma.user.findMany({
      where: {
        hospitalId: patient!.hospitalId,
        role: 'DOCTOR' as any,
        isActive: true,
      },
      select: { id: true },
      take: 3,
    })

    if (doctors.length > 0) {
      await prisma.notification.createMany({
        data: doctors.map((doc) => ({
          hospitalId: patient!.hospitalId,
          userId: doc.id,
          title: 'New Patient Photo for Triage',
          message: `${patient!.firstName} ${patient!.lastName} uploaded a photo${category ? ` (${category})` : ''}. ${description || 'Please review.'}`,
          type: 'GENERAL' as any,
          entityType: 'Document',
          entityId: document.id,
        })),
      })
    }

    return NextResponse.json(
      {
        success: true,
        document: {
          id: document.id,
          fileName: document.originalName,
          description: document.description,
        },
      },
      { status: 201 }
    )
  } catch (err: any) {
    logger.error({ err }, 'Photo upload error:')
    return NextResponse.json(
      { error: await translateError('Failed to upload photo') },
      { status: 500 }
    )
  }
}
