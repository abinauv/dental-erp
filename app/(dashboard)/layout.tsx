import { redirect } from 'next/navigation'
import { getServerSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { DashboardShell } from '@/components/layout/dashboard-shell'
import { ClinicLocaleProvider } from '@/components/i18n/clinic-locale-provider'
import { version } from '@/package.json'
import { getAISettings } from '@/lib/ai/settings'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession()

  if (!session?.user) {
    redirect('/login')
  }

  // A password set by an admin or an import must be replaced before anything
  // else. Read from the database: the session caches the user for minutes.
  const account = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { mustChangePassword: true },
  })
  if (account?.mustChangePassword) {
    redirect('/change-password')
  }

  const hospitalId = (session.user as { hospitalId?: string }).hospitalId

  // Fetch hospital info, and which parts of the AI assistant the clinic uses
  const [hospital, ai] = hospitalId
    ? await Promise.all([
        prisma.hospital.findUnique({
          where: { id: hospitalId },
          select: {
            name: true,
            plan: true,
            logo: true,
            currency: true,
            country: true,
            state: true,
            onboardingCompleted: true,
          },
        }),
        getAISettings(hospitalId),
      ])
    : [null, null]

  // A clinic that hasn't finished setup goes to the wizard. It lives in its own
  // route group, app/(onboarding), so it isn't rendered through this layout:
  // inside it, this redirect sent /onboarding to itself (#117).
  if (hospital && !hospital.onboardingCompleted) {
    redirect('/onboarding')
  }

  const aiFeatures = {
    chat: !!ai?.enabled && ai.chatEnabled,
    commandBar: !!ai?.enabled && ai.commandBarEnabled,
  }

  const su = session.user as { name?: string; email?: string; role?: string }
  const user = {
    name: su.name || 'User',
    email: su.email || '',
    role: su.role || 'RECEPTIONIST',
  }

  const hospitalInfo = hospital
    ? {
        name: hospital.name,
        plan: hospital.plan,
        logo: hospital.logo,
      }
    : undefined

  return (
    <ClinicLocaleProvider
      currency={hospital?.currency || 'INR'}
      country={hospital?.country}
      region={hospital?.state ?? undefined}
    >
      <DashboardShell user={user} hospital={hospitalInfo} version={version} aiFeatures={aiFeatures}>
        {children}
      </DashboardShell>
    </ClinicLocaleProvider>
  )
}
