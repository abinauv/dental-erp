import { NextRequest, NextResponse } from 'next/server'
import { getStorage, toStorageKey } from '@/lib/storage'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'
import { parseFile } from '@/lib/import/parsers'
import { ENTITY_SCHEMAS, coerceValue } from '@/lib/import/schema-definitions'
import { logger } from '@/lib/logger'
import { IMPORT_RUNNERS, type StaffCredential } from './importers'
import { translateError } from '@/lib/i18n/api-messages'

export async function POST(req: NextRequest) {
  const { error, session, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId)
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )

  try {
    const { jobId, mapping, editedRows, skipErrorRows = false } = await req.json()
    if (!jobId)
      return NextResponse.json(
        { error: await translateError('jobId is required') },
        { status: 400 }
      )
    if (!mapping)
      return NextResponse.json(
        { error: await translateError('mapping is required') },
        { status: 400 }
      )

    // Load job
    const job = await prisma.dataImportJob.findFirst({
      where: { id: jobId, hospitalId },
    })
    if (!job)
      return NextResponse.json(
        { error: await translateError('Import job not found') },
        { status: 404 }
      )

    // Mark signoff
    await prisma.dataImportJob.update({
      where: { id: jobId },
      data: { signedOffAt: new Date(), status: 'IMPORTING' },
    })

    // Re-parse full file — see the note in validate/route.ts about legacy keys.
    const { body: buffer } = await getStorage().get(toStorageKey(job.filePath))
    const parsed = await parseFile(buffer, job.fileType)

    const schema = ENTITY_SCHEMAS[job.entityType]

    // Build reverse mapping
    const reverseMap: Record<string, string> = {}
    for (const [sourceCol, targetField] of Object.entries(mapping)) {
      if (targetField) reverseMap[targetField as string] = sourceCol
    }

    // Transform all rows
    const transformedRows: Record<string, any>[] = []
    for (let i = 0; i < parsed.rows.length; i++) {
      const sourceRow = parsed.rows[i]
      const edits = editedRows?.[i]
      const row: Record<string, any> = { _rowNum: i + 1 }

      for (const field of schema.fields) {
        const sourceCol = reverseMap[field.name]
        let rawValue = ''
        if (edits && edits[field.name] !== undefined) {
          rawValue = edits[field.name]
        } else if (sourceCol && sourceRow[sourceCol] !== undefined) {
          rawValue = sourceRow[sourceCol]
        }
        const { value } = coerceValue(rawValue, field)
        row[field.name] = value
      }
      transformedRows.push(row)
    }

    // Import based on entity type
    let successCount = 0
    let errorCount = 0
    const importErrors: { row: number; message: string }[] = []
    // Temporary passwords for imported staff. Returned once in this response
    // (the only place they exist in plain text) so the admin can hand them out.
    const credentials: StaffCredential[] = []

    const runImport = IMPORT_RUNNERS[job.entityType]
    if (!runImport) {
      // The upload step only accepts known entity types, so this is a stale or
      // hand-edited job rather than a normal request. Fail it loudly instead of
      // reporting "0 of 0 rows imported" as a success, which is what the old
      // fall-through switch did.
      const message = `Unknown import type "${job.entityType}"`
      await prisma.dataImportJob.update({
        where: { id: jobId },
        data: { status: 'FAILED', errorLog: message },
      })
      return NextResponse.json({ error: await translateError(message) }, { status: 400 })
    }

    try {
      ;({ successCount, errorCount } = await runImport({
        hospitalId,
        rows: transformedRows,
        skipErrorRows,
        importErrors,
        credentials,
      }))
    } catch (batchErr: any) {
      await prisma.dataImportJob.update({
        where: { id: jobId },
        data: {
          status: 'FAILED',
          errorLog: batchErr.message,
          successCount,
          errorCount,
        },
      })
      // Staff created before the failure still need their passwords.
      return NextResponse.json(
        {
          success: false,
          jobId,
          totalRows: parsed.totalRows,
          imported: successCount,
          skipped: errorCount,
          errors: [{ row: 0, message: batchErr.message }],
          ...(credentials.length > 0 && { credentials }),
        },
        { headers: { 'Cache-Control': 'no-store' } }
      )
    }

    // Update job as completed
    await prisma.dataImportJob.update({
      where: { id: jobId },
      data: {
        status: errorCount > 0 && successCount === 0 ? 'FAILED' : 'COMPLETED',
        completedAt: new Date(),
        successCount,
        errorCount,
        errorLog: importErrors.length > 0 ? JSON.stringify(importErrors) : null,
      },
    })

    // Audit log
    await prisma.auditLog.create({
      data: {
        hospitalId,
        userId: session!.user.id,
        action: 'DATA_IMPORT',
        entityType: job.entityType,
        entityId: jobId,
        newValues: JSON.stringify({
          fileName: job.fileName,
          entityType: job.entityType,
          totalRows: parsed.totalRows,
          imported: successCount,
          skipped: errorCount,
        }),
      },
    })

    return NextResponse.json(
      {
        success: true,
        jobId,
        totalRows: parsed.totalRows,
        imported: successCount,
        skipped: errorCount,
        errors: importErrors.slice(0, 50),
        ...(credentials.length > 0 && { credentials }),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (err: any) {
    logger.error({ err }, 'Data import commit error:')
    return NextResponse.json(
      { error: await translateError(err.message || 'Import failed') },
      { status: 500 }
    )
  }
}
