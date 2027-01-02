'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import { Shield, Lock, Clock } from 'lucide-react'
import { AuditMonitor } from '@/components/ai/audit-monitor'
import { useToast } from '@/hooks/use-toast'

export default function SecuritySettingsPage() {
  const t = useTranslations('settings.security')
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // Password Policy
  const [passwordMinLength, setPasswordMinLength] = useState(8)
  const [passwordRequireUppercase, setPasswordRequireUppercase] = useState(true)
  const [passwordRequireLowercase, setPasswordRequireLowercase] = useState(true)
  const [passwordRequireNumbers, setPasswordRequireNumbers] = useState(true)
  const [passwordRequireSpecialChars, setPasswordRequireSpecialChars] = useState(true)

  useEffect(() => {
    loadSettings()
  }, [])

  const loadSettings = async () => {
    try {
      setLoading(true)
      const response = await fetch('/api/settings/security')

      if (!response.ok) throw new Error(t('loadFailed'))

      const data = await response.json()
      const settings = data.data || {}

      // Load password policy settings
      if (settings.passwordMinLength !== undefined) setPasswordMinLength(settings.passwordMinLength)
      if (settings.passwordRequireUppercase !== undefined)
        setPasswordRequireUppercase(settings.passwordRequireUppercase)
      if (settings.passwordRequireLowercase !== undefined)
        setPasswordRequireLowercase(settings.passwordRequireLowercase)
      if (settings.passwordRequireNumbers !== undefined)
        setPasswordRequireNumbers(settings.passwordRequireNumbers)
      if (settings.passwordRequireSpecialChars !== undefined)
        setPasswordRequireSpecialChars(settings.passwordRequireSpecialChars)
    } catch (error) {
      console.error('Error loading settings:', error)
      toast({
        title: t('error'),
        description: t('loadFailed'),
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }

  const handleSaveSettings = async () => {
    setSaving(true)
    try {
      const response = await fetch('/api/settings/security', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passwordMinLength,
          passwordRequireUppercase,
          passwordRequireLowercase,
          passwordRequireNumbers,
          passwordRequireSpecialChars,
        }),
      })

      if (!response.ok) throw new Error(t('saveFailed'))

      toast({
        title: t('success'),
        description: t('savedSuccess'),
      })
    } catch (error) {
      toast({
        title: t('error'),
        description: t('saveFailed'),
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="container mx-auto p-6">
        <div className="mb-6">
          <h1 className="text-3xl font-bold">{t('title')}</h1>
          <p className="text-muted-foreground">{t('subtitle')}</p>
        </div>
        <div className="flex items-center justify-center h-64">
          <p className="text-muted-foreground">{t('loading')}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="container mx-auto p-6">
      <div className="mb-6">
        <h1 className="text-3xl font-bold flex items-center gap-2">
          <Shield className="w-8 h-8" />
          {t('title')}
        </h1>
        <p className="text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="space-y-6">
        {/* Password Policy */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Lock className="w-5 h-5" />
              {t('passwordPolicy')}
            </CardTitle>
            <CardDescription>{t('passwordPolicyDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-2">
              <Label>{t('minLength')}</Label>
              <Input
                type="number"
                value={passwordMinLength}
                onChange={(e) => setPasswordMinLength(parseInt(e.target.value) || 8)}
                min="6"
                max="32"
              />
              <p className="text-sm text-muted-foreground">{t('minLengthHint')}</p>
            </div>

            <Separator />

            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <Label>{t('requireUppercase')}</Label>
                  <p className="text-sm text-muted-foreground">{t('requireUppercaseHint')}</p>
                </div>
                <Switch
                  checked={passwordRequireUppercase}
                  onCheckedChange={setPasswordRequireUppercase}
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <Label>{t('requireLowercase')}</Label>
                  <p className="text-sm text-muted-foreground">{t('requireLowercaseHint')}</p>
                </div>
                <Switch
                  checked={passwordRequireLowercase}
                  onCheckedChange={setPasswordRequireLowercase}
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <Label>{t('requireNumbers')}</Label>
                  <p className="text-sm text-muted-foreground">{t('requireNumbersHint')}</p>
                </div>
                <Switch
                  checked={passwordRequireNumbers}
                  onCheckedChange={setPasswordRequireNumbers}
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <Label>{t('requireSpecial')}</Label>
                  <p className="text-sm text-muted-foreground">{t('requireSpecialHint')}</p>
                </div>
                <Switch
                  checked={passwordRequireSpecialChars}
                  onCheckedChange={setPasswordRequireSpecialChars}
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button onClick={handleSaveSettings} disabled={saving} size="lg">
                {saving ? t('saving') : t('saveSecuritySettings')}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Signing in */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="w-5 h-5" />
              {t('signIn')}
            </CardTitle>
            <CardDescription>{t('signInDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <ul className="list-disc space-y-1 pl-5">
              <li>{t('signInHours')}</li>
              <li>{t('signInAttempts')}</li>
            </ul>
            <div>
              <p className="font-medium">{t('notYet')}</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
                <li>{t('notYetTwoFactor')}</li>
                <li>{t('notYetIdle')}</li>
                <li>{t('notYetLockout')}</li>
              </ul>
              <p className="mt-2 text-muted-foreground">{t('notYetEarlier')}</p>
            </div>
          </CardContent>
        </Card>

        {/* Audit Log Intelligence */}
        <Card>
          <CardContent className="pt-6">
            <AuditMonitor />
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
