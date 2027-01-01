import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { getAuthUrl } from '@/lib/services/outlook-calendar'
import { createCalendarState } from '@/lib/calendar-oauth-state'
import { translateError } from '@/lib/i18n/api-messages'

// GET /api/integrations/outlook-calendar/auth — Redirect to Microsoft OAuth
export async function GET(req: NextRequest) {
  const { error, session } = await requireAuthAndRole()
  if (error || !session) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  if (!process.env.OUTLOOK_CALENDAR_CLIENT_ID) {
    return NextResponse.json(
      { error: await translateError('Outlook Calendar integration is not configured') },
      { status: 400 }
    )
  }

  const authUrl = getAuthUrl(createCalendarState(session.user.id, 'OUTLOOK'))

  return NextResponse.json({ authUrl })
}
