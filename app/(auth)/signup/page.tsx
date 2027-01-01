import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { Building2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { SignupForm } from '@/components/auth/signup-form'
import { clinicSignupOpen } from '@/lib/clinic-signup'

// Whether sign-up is open depends on the database, so never prerendered.
export const dynamic = 'force-dynamic'

export default async function SignupPage() {
  if (await clinicSignupOpen()) return <SignupForm />

  const t = await getTranslations('auth.signup')
  return (
    <Card className="shadow-lg">
      <CardHeader className="space-y-1 text-center">
        <div className="flex justify-center mb-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Building2 className="h-6 w-6" />
          </div>
        </div>
        <CardTitle className="text-2xl font-bold">{t('closedTitle')}</CardTitle>
        <CardDescription>{t('closedText')}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button asChild className="w-full">
          <Link href="/login">{t('closedSignIn')}</Link>
        </Button>
        <p className="mt-4 text-center text-xs text-muted-foreground">{t('closedOperator')}</p>
      </CardContent>
    </Card>
  )
}
