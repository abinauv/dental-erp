import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { getAuthUrl } from '@/lib/services/outlook-calendar'
import { createOAuthState } from '@/lib/oauth-state'
import { translateError } from '@/lib/i18n/api-messages'

// GET /api/integrations/outlook-calendar/auth — Redirect to Microsoft OAuth
export async function GET(req: NextRequest) {
  const { error, hospitalId, session } = await requireAuthAndRole()
  if (error || !session || !hospitalId) {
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

  // Signed, expiring state binds the callback to this user, hospital and provider.
  const state = createOAuthState({
    userId: session.user.id,
    hospitalId,
    provider: 'OUTLOOK',
  })

  const authUrl = getAuthUrl(state)

  return NextResponse.json({ authUrl })
}
