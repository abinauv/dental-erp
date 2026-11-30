'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { ArrowLeft, Loader2, Mail, Plus, RotateCw, UserPlus, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { EmptyState } from '@/components/ui/empty-state'
import { TablePageSkeleton } from '@/components/ui/page-skeleton'
import { useToast } from '@/hooks/use-toast'
import { useClinicFormatters } from '@/components/i18n/clinic-locale-provider'

interface Invite {
  id: string
  email: string
  name: string | null
  role: string
  status: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'CANCELLED'
  expiresAt: string
  createdAt: string
  acceptedAt: string | null
}

// The roles an invitation can give; admins are made on the Staff page.
const ROLES = ['DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT', 'LAB_TECH'] as const

const STATUS_STYLE: Record<string, string> = {
  PENDING: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  ACCEPTED: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
  EXPIRED: 'bg-muted text-muted-foreground',
  CANCELLED: 'bg-muted text-muted-foreground',
}

/** An invitation that is still pending but past its date can no longer be used. */
function shownStatus(invite: Invite): Invite['status'] {
  return invite.status === 'PENDING' && new Date(invite.expiresAt) < new Date()
    ? 'EXPIRED'
    : invite.status
}

export default function StaffInvitesPage() {
  const t = useTranslations('staff.invites')
  const tRole = useTranslations('staff.role')
  const fmt = useClinicFormatters()
  const { toast } = useToast()
  const [invites, setInvites] = useState<Invite[]>([])
  const [loading, setLoading] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', email: '', role: '' })

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/staff-invites')
      if (!res.ok) throw new Error()
      setInvites((await res.json()).invites)
    } catch {
      toast({ variant: 'destructive', title: t('error'), description: t('loadFailed') })
    } finally {
      setLoading(false)
    }
  }, [t, toast])

  useEffect(() => {
    load()
  }, [load])

  const sent = (emailSent: boolean, email: string) =>
    toast(
      emailSent
        ? { title: t('sentTitle'), description: t('sent', { email }) }
        : { title: t('createdTitle'), description: t('notEmailed', { email }) }
    )

  const invite = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const res = await fetch('/api/staff-invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      sent(data.emailSent, form.email)
      setDialogOpen(false)
      setForm({ name: '', email: '', role: '' })
      load()
    } catch (err) {
      toast({
        variant: 'destructive',
        title: t('error'),
        description: (err as Error).message || t('inviteFailed'),
      })
    } finally {
      setSaving(false)
    }
  }

  const act = async (target: Invite, action: 'resend' | 'cancel') => {
    setBusy(target.id)
    try {
      const res = await fetch(`/api/staff-invites/${target.id}`, {
        method: action === 'resend' ? 'POST' : 'DELETE',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      if (action === 'resend') sent(data.emailSent, target.email)
      else toast({ title: t('cancelled', { email: target.email }) })
      load()
    } catch (err) {
      toast({
        variant: 'destructive',
        title: t('error'),
        description: (err as Error).message || t('actionFailed'),
      })
    } finally {
      setBusy(null)
    }
  }

  if (loading) return <TablePageSkeleton rows={5} cols={6} />

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-4">
          <Link href="/staff">
            <Button variant="ghost" size="icon" aria-label={t('back')}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{t('title')}</h1>
            <p className="text-muted-foreground">{t('subtitle')}</p>
          </div>
        </div>
        <Button onClick={() => setDialogOpen(true)}>
          <Plus className="h-4 w-4 mr-2" />
          {t('invite')}
        </Button>
      </div>

      {invites.length === 0 ? (
        <EmptyState
          icon={UserPlus}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          actionLabel={t('invite')}
          onAction={() => setDialogOpen(true)}
        />
      ) : (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <Table className="min-w-[720px]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t('colName')}</TableHead>
                  <TableHead>{t('colRole')}</TableHead>
                  <TableHead>{t('colStatus')}</TableHead>
                  <TableHead>{t('colSent')}</TableHead>
                  <TableHead>{t('colExpires')}</TableHead>
                  <TableHead className="text-right">{t('colActions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invites.map((item) => {
                  const status = shownStatus(item)
                  const open = item.status === 'PENDING'
                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        <div className="font-medium">{item.name || item.email}</div>
                        <div className="text-sm text-muted-foreground flex items-center gap-1">
                          <Mail className="h-3 w-3" />
                          {item.email}
                        </div>
                      </TableCell>
                      <TableCell>{tRole.has(item.role) ? tRole(item.role) : item.role}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={STATUS_STYLE[status]}>
                          {t(`status.${status}`)}
                        </Badge>
                      </TableCell>
                      <TableCell>{fmt.formatDate(item.createdAt)}</TableCell>
                      <TableCell>
                        {status === 'ACCEPTED' && item.acceptedAt
                          ? t('acceptedOn', { date: fmt.formatDate(item.acceptedAt) })
                          : fmt.formatDate(item.expiresAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        {open && (
                          <div className="flex justify-end gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busy === item.id}
                              onClick={() => act(item, 'resend')}
                            >
                              <RotateCw className="h-4 w-4 mr-1" />
                              {t('resend')}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy === item.id}
                              onClick={() => act(item, 'cancel')}
                            >
                              <XCircle className="h-4 w-4 mr-1" />
                              {t('cancel')}
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <form onSubmit={invite}>
            <DialogHeader>
              <DialogTitle>{t('dialogTitle')}</DialogTitle>
              <DialogDescription>{t('dialogDescription')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label htmlFor="invite-name">{t('name')}</Label>
                <Input
                  id="invite-name"
                  required
                  minLength={2}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="invite-email">{t('email')}</Label>
                <Input
                  id="invite-email"
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="invite-role">{t('role')}</Label>
                <Select value={form.role} onValueChange={(role) => setForm({ ...form, role })}>
                  <SelectTrigger id="invite-role">
                    <SelectValue placeholder={t('rolePlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLES.map((role) => (
                      <SelectItem key={role} value={role}>
                        {tRole(role)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                {t('close')}
              </Button>
              <Button type="submit" disabled={saving || !form.role}>
                {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                {t('send')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
