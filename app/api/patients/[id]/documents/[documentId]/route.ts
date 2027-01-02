import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import prisma from '@/lib/prisma'
import { getStorage, StorageNotFoundError, toStorageKey } from '@/lib/storage'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { contentDisposition } from '@/lib/file-safety'

// GET /api/patients/[id]/documents/[documentId] - Get/download a specific document
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; documentId: string }> }
) {
  const { error, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id, documentId } = await params

    const document = await prisma.document.findFirst({
      where: {
        id: documentId,
        patientId: id,
        hospitalId,
      },
    })

    if (!document) {
      return NextResponse.json(
        { error: await translateError('Document not found') },
        { status: 404 }
      )
    }

    const { searchParams } = new URL(req.url)
    const download = searchParams.get('download') === 'true'

    // If just requesting metadata, return the document info
    if (!download) {
      return NextResponse.json({
        success: true,
        document,
      })
    }

    // If download requested, serve the file.
    //
    // `filePath` exists in three historical shapes and toStorageKey accepts
    // all of them. That is what makes patient-portal triage photos downloadable
    // at all: they were written without the `/uploads` prefix that the previous
    // `path.join(process.cwd(), document.filePath)` arithmetic assumed, so this
    // endpoint answered 404 for every one of them.
    let object
    try {
      object = await getStorage().get(toStorageKey(document.filePath))
    } catch (err) {
      if (err instanceof StorageNotFoundError) {
        return NextResponse.json(
          { error: await translateError('File not found in storage') },
          { status: 404 }
        )
      }
      throw err
    }

    return new NextResponse(new Uint8Array(object.body), {
      headers: {
        'Content-Type': object.contentType,
        'Content-Disposition': contentDisposition('attachment', document.originalName),
        'X-Content-Type-Options': 'nosniff',
        // The stored size, not the recorded one — they disagree if a file was
        // ever replaced out of band, and a wrong Content-Length truncates.
        'Content-Length': object.size.toString(),
      },
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Error fetching document:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch document') },
      { status: 500 }
    )
  }
}

// PATCH /api/patients/[id]/documents/[documentId] - Update document metadata
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; documentId: string }> }
) {
  const { error, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id, documentId } = await params

    const document = await prisma.document.findFirst({
      where: {
        id: documentId,
        patientId: id,
        hospitalId,
      },
    })

    if (!document) {
      return NextResponse.json(
        { error: await translateError('Document not found') },
        { status: 404 }
      )
    }

    const body = await req.json()
    const { description, documentType, treatmentId } = body

    const updateData: any = {}

    if (description !== undefined) {
      updateData.description = description
    }

    if (documentType) {
      updateData.documentType = documentType
    }

    if (treatmentId !== undefined) {
      // The treatment must be this patient's own, as when uploading.
      if (treatmentId) {
        const treatment = await prisma.treatment.findFirst({
          where: { id: String(treatmentId), hospitalId, patientId: id },
          select: { id: true },
        })
        if (!treatment) {
          return NextResponse.json(
            { error: await translateError('Treatment not found') },
            { status: 404 }
          )
        }
      }
      updateData.treatmentId = treatmentId || null
    }

    const updatedDocument = await prisma.document.update({
      where: { id: documentId },
      data: updateData,
    })

    return NextResponse.json({
      success: true,
      document: updatedDocument,
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Error updating document:')
    return NextResponse.json(
      { error: await translateError('Failed to update document') },
      { status: 500 }
    )
  }
}

// DELETE /api/patients/[id]/documents/[documentId] - Delete a document
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; documentId: string }> }
) {
  const { error, user, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id, documentId } = await params

    const document = await prisma.document.findFirst({
      where: {
        id: documentId,
        patientId: id,
        hospitalId,
      },
    })

    if (!document) {
      return NextResponse.json(
        { error: await translateError('Document not found') },
        { status: 404 }
      )
    }

    const { searchParams } = new URL(req.url)
    const permanent = searchParams.get('permanent') === 'true'

    if (permanent) {
      if (user.role !== 'ADMIN') {
        return NextResponse.json({ error: await translateError('Forbidden') }, { status: 403 })
      }

      // Remove the bytes before the row. Deletes are idempotent by driver
      // contract, so a file that is already gone is not an error — which is
      // what the previous existsSync guard was really for. It also meant a
      // triage photo, whose stored path never resolved, was skipped silently
      // and left on disk after its record said it was permanently deleted.
      await getStorage().delete(toStorageKey(document.filePath))

      // Delete from database
      await prisma.document.delete({
        where: { id: documentId },
      })

      return NextResponse.json({
        success: true,
        message: 'Document permanently deleted',
      })
    } else {
      // Soft delete (archive)
      await prisma.document.update({
        where: { id: documentId },
        data: { isArchived: true },
      })

      return NextResponse.json({
        success: true,
        message: 'Document archived',
      })
    }
  } catch (error: any) {
    logger.error({ err: error }, 'Error deleting document:')
    return NextResponse.json(
      { error: await translateError('Failed to delete document') },
      { status: 500 }
    )
  }
}
