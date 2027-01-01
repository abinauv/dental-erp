import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { getAuthUrl } from '@/lib/services/google-calendar'
import { createCalendarState } from '@/lib/calendar-oauth-state'
import { translateError } from '@/lib/i18n/api-messages'

// GET /api/integrations/google-calendar/auth — Redirect to Google OAuth
export async function GET(req: NextRequest) {
  const { error, session } = await requireAuthAndRole()
  if (error || !session) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  if (!process.env.GOOGLE_CALENDAR_CLIENT_ID) {
    return NextResponse.json(
      { error: await translateError('Google Calendar integration is not configured') },
      { status: 400 }
    )
  }

  const authUrl = getAuthUrl(createCalendarState(session.user.id, 'GOOGLE'))

  return NextResponse.json({ authUrl })
}
