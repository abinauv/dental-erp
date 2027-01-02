import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { getStorage, keyBelongsToHospital, StorageNotFoundError, toStorageKey } from '@/lib/storage'
import { storedFileHeaders } from '@/lib/file-safety'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// What a role may open within its own clinic. Staff papers (contracts, ID
// proofs) are for admins and the person they're about; import spreadsheets,
// which list whole tables of people, are for admins.
function mayOpen(key: string, user: { role: string; staffId?: string | null }): boolean {
  const [, name = '', owner] = key.split('/')
  // A local disk on Windows or macOS opens the same folder in any case.
  const folder = name.toLowerCase()
  if (user.role === 'ADMIN') return true
  if (folder === 'imports') return false
  if (folder === 'staff') return !!user.staffId && owner === user.staffId
  return true
}

// GET /api/uploads/[...path] - Serve uploaded files
export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { error, hospitalId, user } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { path: pathSegments } = await params
    const requested = pathSegments.join('/')

    // Multi-tenant isolation: a storage key's first segment is the hospital
    // that owns the file, so this comparison is what keeps one clinic out of
    // another clinic's patient records.
    //
    // It runs before storage is touched and before the 404 below, deliberately.
    // Answering 404 for "exists but is not yours" and 403 for "not yours" in
    // the other order would turn this endpoint into an oracle for whether a
    // given file exists in some other clinic.
    //
    // keyBelongsToHospital also answers false for a malformed or traversing
    // key, so those land here as 403 rather than reaching the driver.
    if (
      !keyBelongsToHospital(requested, hospitalId) ||
      !mayOpen(toStorageKey(requested), user as { role: string; staffId?: string | null })
    ) {
      return NextResponse.json({ error: await translateError('Access denied') }, { status: 403 })
    }

    const key = toStorageKey(requested)
    const object = await getStorage().get(key)

    return new NextResponse(new Uint8Array(object.body), {
      headers: {
        ...storedFileHeaders(object.contentType, key.split('/').pop() ?? 'file'),
        'Content-Length': String(object.size),
        'Cache-Control': 'private, max-age=3600',
      },
    })
  } catch (error: unknown) {
    if (error instanceof StorageNotFoundError) {
      return NextResponse.json({ error: await translateError('File not found') }, { status: 404 })
    }
    logger.error({ err: error }, 'Error serving file:')
    return NextResponse.json({ error: await translateError('Failed to serve file') }, { status: 500 })
  }
}
