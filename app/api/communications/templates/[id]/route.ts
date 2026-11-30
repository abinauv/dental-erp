import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { templateService } from '@/lib/services/template.service'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

const updateTemplateSchema = z.object({
  name: z.string().optional(),
  subject: z.string().optional(),
  content: z.string().optional(),
  language: z.string().optional(),
  isActive: z.boolean().optional(),
  isDefault: z.boolean().optional(),
})

// GET /api/communications/templates/[id] - Get template by ID
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    const template = await templateService.getTemplate(id, hospitalId)

    if (!template) {
      return NextResponse.json(
        { error: await translateError('Template not found') },
        { status: 404 }
      )
    }

    return NextResponse.json({
      success: true,
      data: template,
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Get template error:')
    return NextResponse.json(
      { error: await translateError(error.message || 'Failed to get template') },
      { status: 500 }
    )
  }
}

// PUT /api/communications/templates/[id] - Update template
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId, session } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    if (!['ADMIN', 'DOCTOR'].includes(session?.user?.role || '')) {
      return NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    }

    const body = await req.json()
    const data = updateTemplateSchema.parse(body)

    // Validate template content if provided, for the template's own channel
    if (data.content) {
      const existing = await templateService.getTemplate(id, hospitalId)
      if (!existing) {
        return NextResponse.json(
          { error: await translateError('Template not found') },
          { status: 404 }
        )
      }
      const validation = templateService.validateTemplate(data.content, existing.channel)

      if (!validation.isValid) {
        return NextResponse.json(
          {
            error: await translateError('Template validation failed'),
            validationErrors: validation.errors,
            unknownVariables: validation.unknownVariables,
          },
          { status: 400 }
        )
      }
    }

    const template = await templateService.updateTemplate(id, data, hospitalId)

    return NextResponse.json({
      success: true,
      data: template,
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Update template error:')
    return NextResponse.json(
      { error: await translateError(error.message || 'Failed to update template') },
      { status: 500 }
    )
  }
}

// DELETE /api/communications/templates/[id] - Delete template
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId, session } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    if (session?.user?.role !== 'ADMIN') {
      return NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    }

    await templateService.deleteTemplate(id, hospitalId)

    return NextResponse.json({
      success: true,
      message: 'Template deleted successfully',
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Delete template error:')
    return NextResponse.json(
      { error: await translateError(error.message || 'Failed to delete template') },
      { status: 500 }
    )
  }
}
