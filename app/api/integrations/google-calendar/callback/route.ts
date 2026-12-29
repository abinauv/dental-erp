import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getAuthenticatedHospital } from '@/lib/api-helpers'
import { exchangeCodeForTokens, listCalendars } from '@/lib/services/google-calendar'
import { encryptCalendarToken } from '@/lib/calendar-tokens'
import { verifyOAuthState } from '@/lib/oauth-state'
import { logger } from '@/lib/logger'

// GET /api/integrations/google-calendar/callback — OAuth callback
export async function GET(req: NextRequest) {
  try {
    const code = req.nextUrl.searchParams.get('code')
    const state = req.nextUrl.searchParams.get('state')
    const errorParam = req.nextUrl.searchParams.get('error')

    if (errorParam) {
      // User denied access
      return NextResponse.redirect(new URL('/settings/integrations?error=denied', req.url))
    }

    if (!code || !state) {
      return NextResponse.redirect(new URL('/settings/integrations?error=missing_params', req.url))
    }

    // Verify the HMAC-signed, expiring state and bind it to the current browser
    // session so an attacker cannot attach their own OAuth code to another user.
    const stateData = verifyOAuthState(state, 'GOOGLE')
    if (!stateData) {
      return NextResponse.redirect(new URL('/settings/integrations?error=invalid_state', req.url))
    }

    const { user, hospitalId } = await getAuthenticatedHospital()
    if (
      !user ||
      !hospitalId ||
      user.id !== stateData.userId ||
      hospitalId !== stateData.hospitalId
    ) {
      return NextResponse.redirect(new URL('/settings/integrations?error=invalid_state', req.url))
    }

    const { userId } = stateData

    // Exchange code for tokens
    const tokens = await exchangeCodeForTokens(code)
    if (!tokens.access_token) {
      throw new Error('Token response missing access token')
    }

    // Encrypt tokens before they touch the database.
    const encryptedAccessToken = encryptCalendarToken(tokens.access_token)
    const encryptedRefreshToken = tokens.refresh_token
      ? encryptCalendarToken(tokens.refresh_token)
      : null

    if (!encryptedRefreshToken) {
      const existing = await prisma.calendarIntegration.findUnique({
        where: { userId_provider: { userId, provider: 'GOOGLE' } },
        select: { id: true },
      })
      if (!existing) {
        throw new Error('Token response missing refresh token')
      }
    }

    // Get user's primary calendar ID
    let calendarId = 'primary'
    try {
      const calendars = await listCalendars(tokens.access_token)
      const primary = calendars.find((c: any) => c.primary)
      if (primary) calendarId = primary.id
    } catch {
      // Default to "primary"
    }

    // Upsert the integration record
    await prisma.calendarIntegration.upsert({
      where: {
        userId_provider: {
          userId,
          provider: 'GOOGLE',
        },
      },
      update: {
        accessToken: encryptedAccessToken,
        ...(encryptedRefreshToken ? { refreshToken: encryptedRefreshToken } : {}),
        calendarId,
        syncEnabled: true,
      },
      create: {
        hospitalId,
        userId,
        provider: 'GOOGLE',
        accessToken: encryptedAccessToken,
        refreshToken: encryptedRefreshToken!,
        calendarId,
        syncEnabled: true,
      },
    })

    return NextResponse.redirect(new URL('/settings/integrations?success=connected', req.url))
  } catch (err) {
    logger.error({ err }, 'Google Calendar callback error:')
    return NextResponse.redirect(new URL('/settings/integrations?error=token_exchange', req.url))
  }
}
