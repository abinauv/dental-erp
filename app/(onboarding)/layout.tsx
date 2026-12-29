import { redirect } from 'next/navigation'
import { getServerSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ClinicLocaleProvider } from '@/components/i18n/clinic-locale-provider'

/**
 * The setup wizard for a newly signed-up clinic, on its own page.
 *
 * It sits outside the (dashboard) group on purpose. That layout sends a clinic
 * that hasn't finished setup to /onboarding, so a wizard rendered through it
 * redirected to itself and showed a blank page (#117).
 */
export default async function OnboardingLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession()
  if (!session?.user) {
    redirect('/login')
  }

  // As the dashboard: a password set by an admin or an import comes first.
  const account = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { mustChangePassword: true },
  })
  if (account?.mustChangePassword) {
    redirect('/change-password')
  }

  const hospitalId = (session.user as { hospitalId?: string }).hospitalId
  const hospital = hospitalId
    ? await prisma.hospital.findUnique({
        where: { id: hospitalId },
        select: { currency: true, timezone: true, onboardingCompleted: true },
      })
    : null

  // Set up already: nothing to do here.
  if (hospital?.onboardingCompleted) {
    redirect('/dashboard')
  }

  return (
    <ClinicLocaleProvider
      currency={hospital?.currency || 'INR'}
      timeZone={hospital?.timezone || 'Asia/Kolkata'}
    >
      {children}
    </ClinicLocaleProvider>
  )
}
