'use client'

import { useState, useEffect, use } from 'react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useClinicFormatters } from '@/components/i18n/clinic-locale-provider'
import { PatientAllergies } from '@/components/patients/patient-allergies'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Progress } from '@/components/ui/progress'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  ArrowLeft,
  User,
  Phone,
  Mail,
  FileText,
  CheckCircle,
  XCircle,
  Edit,
  Printer,
  AlertCircle,
  Play,
  ClipboardCheck,
} from 'lucide-react'
import {
  treatmentPlanStatusConfig,
  treatmentPlanItemStatusConfig,
  procedureCategoryConfig,
  calculatePlanProgress,
} from '@/lib/treatment-utils'

interface TreatmentPlanItem {
  id: string
  priority: number
  toothNumbers: string | null
  estimatedCost: string | number
  notes: string | null
  status: string
  procedure: {
    id: string
    code: string
    name: string
    category: string
    description: string | null
    defaultDuration: number
    basePrice: string | number
    preInstructions: string | null
    postInstructions: string | null
  }
}

interface TreatmentPlan {
  id: string
  planNumber: string
  title: string
  notes: string | null
  status: string
  estimatedCost: string | number
  estimatedDuration: number | null
  startDate: string | null
  expectedEndDate: string | null
  completedDate: string | null
  consentGiven: boolean
  createdAt: string
  updatedAt: string
  patient: {
    id: string
    patientId: string
    firstName: string
    lastName: string
    phone: string
    email: string | null
    dateOfBirth: string | null
    gender: string | null
  }
  items: TreatmentPlanItem[]
}

export default function TreatmentPlanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const t = useTranslations('treatments.planDetail')
  const tStatus = useTranslations('treatments.planStatus')
  const tItemStatus = useTranslations('treatments.itemStatus')
  const tCategory = useTranslations('treatments.category')
  const fmt = useClinicFormatters()
  const [plan, setPlan] = useState<TreatmentPlan | null>(null)
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [consentDialogOpen, setConsentDialogOpen] = useState(false)
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)

  const fetchPlan = async () => {
    try {
      setLoading(true)
      const response = await fetch(`/api/treatment-plans/${id}`)
      if (!response.ok) throw new Error('Failed to fetch treatment plan')
      const data = await response.json()
      setPlan(data)
    } catch (error) {
      console.error('Error fetching treatment plan:', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchPlan()
  }, [id])

  const handleStatusChange = async (status: string) => {
    try {
      setActionLoading(true)
      const response = await fetch(`/api/treatment-plans/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      if (!response.ok) throw new Error('Failed to update status')
      fetchPlan()
    } catch (error) {
      console.error('Error updating status:', error)
    } finally {
      setActionLoading(false)
    }
  }

  const handleConsentGiven = async () => {
    try {
      setActionLoading(true)
      const response = await fetch(`/api/treatment-plans/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          consentGiven: true,
          status: plan?.status === 'PROPOSED' ? 'ACCEPTED' : plan?.status,
        }),
      })
      if (!response.ok) throw new Error('Failed to record consent')
      setConsentDialogOpen(false)
      fetchPlan()
    } catch (error) {
      console.error('Error recording consent:', error)
    } finally {
      setActionLoading(false)
    }
  }

  const handleCancelPlan = async () => {
    try {
      setActionLoading(true)
      const response = await fetch(`/api/treatment-plans/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'CANCELLED' }),
      })
      if (!response.ok) throw new Error('Failed to cancel plan')
      setCancelDialogOpen(false)
      fetchPlan()
    } catch (error) {
      console.error('Error cancelling plan:', error)
    } finally {
      setActionLoading(false)
    }
  }

  const getStatusBadge = (status: string) => {
    const config = treatmentPlanStatusConfig[status] || {
      label: status,
      color: 'text-foreground',
      bgColor: 'bg-muted',
    }
    const label = tStatus.has(status) ? tStatus(status) : config.label
    return <Badge className={`${config.bgColor} ${config.color} border-0 text-sm`}>{label}</Badge>
  }

  const getItemStatusBadge = (status: string) => {
    const config = treatmentPlanItemStatusConfig[status] || {
      label: status,
      color: 'text-foreground',
      bgColor: 'bg-muted',
    }
    const label = tItemStatus.has(status) ? tItemStatus(status) : config.label
    return <Badge className={`${config.bgColor} ${config.color} border-0`}>{label}</Badge>
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Skeleton className="h-64 lg:col-span-2" />
          <Skeleton className="h-64" />
        </div>
      </div>
    )
  }

  if (!plan) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-4">
        <AlertCircle className="h-12 w-12 text-muted-foreground" />
        <p className="text-muted-foreground">{t('notFound')}</p>
        <Link href="/treatments/plans">
          <Button variant="outline">{t('backToPlans')}</Button>
        </Link>
      </div>
    )
  }

  const progress = calculatePlanProgress(plan.items)

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-4">
          <Link href="/treatments/plans">
            <Button variant="ghost" size="icon">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-bold tracking-tight">{plan.planNumber}</h1>
              {getStatusBadge(plan.status)}
              {plan.consentGiven && (
                <Badge variant="outline" className="bg-green-50 text-green-700">
                  <CheckCircle className="h-3 w-3 mr-1" />
                  {t('consentGiven')}
                </Badge>
              )}
            </div>
            <p className="text-muted-foreground">{plan.title}</p>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          {plan.status === 'DRAFT' && (
            <Button onClick={() => handleStatusChange('PROPOSED')} disabled={actionLoading}>
              <FileText className="h-4 w-4 mr-2" />
              {t('proposeToPatient')}
            </Button>
          )}
          {plan.status === 'PROPOSED' && !plan.consentGiven && (
            <Button onClick={() => setConsentDialogOpen(true)}>
              <ClipboardCheck className="h-4 w-4 mr-2" />
              {t('recordConsent')}
            </Button>
          )}
          {plan.status === 'ACCEPTED' && (
            <Button onClick={() => handleStatusChange('IN_PROGRESS')} disabled={actionLoading}>
              <Play className="h-4 w-4 mr-2" />
              {t('startTreatment')}
            </Button>
          )}
          {!['COMPLETED', 'CANCELLED'].includes(plan.status) && (
            <>
              <Link href={`/treatments/plans/${id}/edit`}>
                <Button variant="outline">
                  <Edit className="h-4 w-4 mr-2" />
                  {t('edit')}
                </Button>
              </Link>
              <Button
                variant="outline"
                className="text-red-600"
                onClick={() => setCancelDialogOpen(true)}
              >
                <XCircle className="h-4 w-4 mr-2" />
                {t('cancelPlan')}
              </Button>
            </>
          )}
          <Button variant="outline">
            <Printer className="h-4 w-4 mr-2" />
            {t('print')}
          </Button>
        </div>
      </div>

      <PatientAllergies patientId={plan.patient.id} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Content */}
        <div className="lg:col-span-2 space-y-6">
          {/* Progress */}
          <Card>
            <CardHeader>
              <CardTitle>{t('treatmentProgress')}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">
                    {t('proceduresCompleted', {
                      completed: plan.items.filter((i) => i.status === 'COMPLETED').length,
                      total: plan.items.length,
                    })}
                  </span>
                  <span className="text-sm font-medium">{progress}%</span>
                </div>
                <Progress value={progress} className="h-3" />
              </div>
            </CardContent>
          </Card>

          {/* Procedures */}
          <Card>
            <CardHeader>
              <CardTitle>{t('treatmentProcedures')}</CardTitle>
              <CardDescription>{t('treatmentProceduresDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">#</TableHead>
                    <TableHead>{t('colProcedure')}</TableHead>
                    <TableHead>{t('colTeeth')}</TableHead>
                    <TableHead>{t('colCost')}</TableHead>
                    <TableHead>{t('colStatus')}</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {plan.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="font-medium">{item.priority}</TableCell>
                      <TableCell>
                        <div className="font-medium">{item.procedure.name}</div>
                        <div className="text-sm text-muted-foreground">{item.procedure.code}</div>
                        <Badge
                          variant="outline"
                          className={`mt-1 ${procedureCategoryConfig[item.procedure.category]?.bgColor} ${procedureCategoryConfig[item.procedure.category]?.color} border-0`}
                        >
                          {tCategory.has(item.procedure.category)
                            ? tCategory(item.procedure.category)
                            : procedureCategoryConfig[item.procedure.category]?.label}
                        </Badge>
                        {item.notes && (
                          <p className="text-sm text-muted-foreground mt-1">{item.notes}</p>
                        )}
                      </TableCell>
                      <TableCell>{item.toothNumbers || '-'}</TableCell>
                      <TableCell>{fmt.formatCurrency(item.estimatedCost)}</TableCell>
                      <TableCell>{getItemStatusBadge(item.status)}</TableCell>
                      <TableCell>
                        {item.status === 'PENDING' && plan.status === 'IN_PROGRESS' && (
                          <Link
                            href={`/treatments/new?patientId=${plan.patient.id}&procedureId=${item.procedure.id}`}
                          >
                            <Button size="sm" variant="outline">
                              {t('start')}
                            </Button>
                          </Link>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell colSpan={3} className="text-right font-medium">
                      {t('totalCost')}
                    </TableCell>
                    <TableCell className="font-bold text-lg">
                      {fmt.formatCurrency(plan.estimatedCost)}
                    </TableCell>
                    <TableCell colSpan={2}></TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Notes */}
          {plan.notes && (
            <Card>
              <CardHeader>
                <CardTitle>{t('notes')}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-muted-foreground">{plan.notes}</p>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* Patient Info */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <User className="h-5 w-5" />
                {t('patient')}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                  <User className="h-6 w-6 text-primary" />
                </div>
                <div>
                  <div className="font-medium">
                    {plan.patient.firstName} {plan.patient.lastName}
                  </div>
                  <div className="text-sm text-muted-foreground">{plan.patient.patientId}</div>
                </div>
              </div>

              <Separator />

              <div className="space-y-2 text-sm">
                <div className="flex items-center gap-2">
                  <Phone className="h-4 w-4 text-muted-foreground" />
                  {plan.patient.phone}
                </div>
                {plan.patient.email && (
                  <div className="flex items-center gap-2">
                    <Mail className="h-4 w-4 text-muted-foreground" />
                    {plan.patient.email}
                  </div>
                )}
              </div>

              <Link href={`/patients/${plan.patient.id}`}>
                <Button variant="outline" className="w-full">
                  {t('viewProfile')}
                </Button>
              </Link>
            </CardContent>
          </Card>

          {/* Plan Summary */}
          <Card>
            <CardHeader>
              <CardTitle>{t('planSummary')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-sm text-muted-foreground">{t('totalCostLabel')}</div>
                  <div className="font-bold text-lg">{fmt.formatCurrency(plan.estimatedCost)}</div>
                </div>
                <div>
                  <div className="text-sm text-muted-foreground">{t('procedures')}</div>
                  <div className="font-bold text-lg">{plan.items.length}</div>
                </div>
              </div>

              {!!plan.estimatedDuration && (
                <div>
                  <div className="text-sm text-muted-foreground">{t('estDuration')}</div>
                  <div className="font-medium">
                    {t('durationHours', { hours: Math.round(plan.estimatedDuration / 60) })}
                  </div>
                </div>
              )}

              <Separator />

              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{t('created')}</span>
                  <span>{fmt.formatDate(plan.createdAt)}</span>
                </div>
                {plan.startDate && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('startDate')}</span>
                    <span>{fmt.formatDate(plan.startDate)}</span>
                  </div>
                )}
                {plan.expectedEndDate && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('expectedEnd')}</span>
                    <span>{fmt.formatDate(plan.expectedEndDate)}</span>
                  </div>
                )}
                {plan.completedDate && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('completed')}</span>
                    <span>{fmt.formatDate(plan.completedDate)}</span>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Consent Dialog */}
      <Dialog open={consentDialogOpen} onOpenChange={setConsentDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('consentTitle')}</DialogTitle>
            <DialogDescription>{t('consentDesc')}</DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <p className="text-sm text-muted-foreground">{t('consentIntro')}</p>
            <ul className="list-disc list-inside text-sm text-muted-foreground mt-2 space-y-1">
              <li>{t('consentItem1')}</li>
              <li>{t('consentItem2')}</li>
              <li>{t('consentItem3')}</li>
              <li>{t('consentItem4')}</li>
            </ul>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConsentDialogOpen(false)}>
              {t('cancel')}
            </Button>
            <Button onClick={handleConsentGiven} disabled={actionLoading}>
              {actionLoading ? t('recording') : t('confirmConsent')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancel Dialog */}
      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('cancelTitle')}</DialogTitle>
            <DialogDescription>{t('cancelDesc')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelDialogOpen(false)}>
              {t('keepPlan')}
            </Button>
            <Button variant="destructive" onClick={handleCancelPlan} disabled={actionLoading}>
              {actionLoading ? t('cancelling') : t('cancelPlan')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
