'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Checkbox } from '@/components/ui/checkbox'
import { useToast } from '@/hooks/use-toast'
import { useClinicFormatters } from '@/components/i18n/clinic-locale-provider'
import { Loader2 } from 'lucide-react'

interface DentalChartEntry {
  id: string
  toothNumber: number
  toothNotation: string
  condition: string
  severity: string
  mesial: boolean
  distal: boolean
  occlusal: boolean
  buccal: boolean
  lingual: boolean
  notes?: string
  diagnosedDate: string
  resolvedDate?: string
}

interface DentalChartProps {
  patientId: string
}

// Condition/severity display labels live in the `clinical.chart.condition` /
// `.severity` catalogues, resolved by value; only the value and swatch colour
// stay in code so the stored enum values remain English.
const TOOTH_CONDITIONS = [
  { value: 'HEALTHY', color: 'bg-green-500' },
  { value: 'CARIES', color: 'bg-red-500' },
  { value: 'FILLED', color: 'bg-blue-500' },
  { value: 'CROWN', color: 'bg-yellow-500' },
  { value: 'BRIDGE', color: 'bg-orange-500' },
  { value: 'IMPLANT', color: 'bg-purple-500' },
  { value: 'ROOT_CANAL', color: 'bg-pink-500' },
  { value: 'EXTRACTION', color: 'bg-gray-700' },
  { value: 'MISSING', color: 'bg-gray-400' },
  { value: 'FRACTURED', color: 'bg-amber-600' },
  { value: 'SENSITIVE', color: 'bg-cyan-500' },
  { value: 'MOBILITY', color: 'bg-indigo-500' },
]

const SEVERITY_VALUES = ['MILD', 'MODERATE', 'SEVERE']

// FDI notation tooth positions
const UPPER_RIGHT = [18, 17, 16, 15, 14, 13, 12, 11]
const UPPER_LEFT = [21, 22, 23, 24, 25, 26, 27, 28]
const LOWER_LEFT = [31, 32, 33, 34, 35, 36, 37, 38]
const LOWER_RIGHT = [48, 47, 46, 45, 44, 43, 42, 41]

// Tooth-type keys into the `clinical.chart.toothName` catalogue, by FDI number.
const TOOTH_NAME_KEYS: Record<number, string> = {
  // Upper right
  18: 'thirdMolar',
  17: 'secondMolar',
  16: 'firstMolar',
  15: 'secondPremolar',
  14: 'firstPremolar',
  13: 'canine',
  12: 'lateralIncisor',
  11: 'centralIncisor',
  // Upper left
  21: 'centralIncisor',
  22: 'lateralIncisor',
  23: 'canine',
  24: 'firstPremolar',
  25: 'secondPremolar',
  26: 'firstMolar',
  27: 'secondMolar',
  28: 'thirdMolar',
  // Lower left
  31: 'centralIncisor',
  32: 'lateralIncisor',
  33: 'canine',
  34: 'firstPremolar',
  35: 'secondPremolar',
  36: 'firstMolar',
  37: 'secondMolar',
  38: 'thirdMolar',
  // Lower right
  41: 'centralIncisor',
  42: 'lateralIncisor',
  43: 'canine',
  44: 'firstPremolar',
  45: 'secondPremolar',
  46: 'firstMolar',
  47: 'secondMolar',
  48: 'thirdMolar',
}

function getConditionColor(condition: string): string {
  const found = TOOTH_CONDITIONS.find((c) => c.value === condition)
  return found?.color || 'bg-gray-300'
}

interface ToothProps {
  number: number
  entries: DentalChartEntry[]
  onClick: (toothNumber: number) => void
  isUpper: boolean
}

const TOOTH_FILL: Record<string, string> = {
  HEALTHY: '#22c55e',
  CARIES: '#ef4444',
  FILLED: '#3b82f6',
  CROWN: '#eab308',
  BRIDGE: '#f97316',
  IMPLANT: '#a855f7',
  ROOT_CANAL: '#ec4899',
  EXTRACTION: '#374151',
  MISSING: '#9ca3af',
  FRACTURED: '#d97706',
  SENSITIVE: '#06b6d4',
  MOBILITY: '#6366f1',
}


function Tooth({ number, entries, onClick, isUpper }: ToothProps) {
  const t = useTranslations('clinical.chart')
  const activeEntry = entries.find((e) => !e.resolvedDate)
  const condition = activeEntry?.condition || 'HEALTHY'
  const isMissing = condition === 'MISSING' || condition === 'EXTRACTION'
  const toothType = TOOTH_NAME_KEYS[number]

  // Each tooth family has its own anatomical crown and root silhouette.
  const shapes: Record<string, string> = {
    thirdMolar:
      'M12 37 Q7 32 10 23 Q12 15 19 17 Q24 11 29 17 Q37 13 39 23 Q43 32 36 38 L34 48 Q31 54 27 46 L24 42 L21 47 Q16 54 14 47 Z',
    secondMolar:
      'M13 37 Q7 31 11 22 Q14 15 21 18 Q25 13 30 18 Q38 15 39 24 Q42 32 35 38 L34 49 Q30 55 26 45 L24 41 L21 47 Q16 54 14 47 Z',
    firstMolar:
      'M12 36 Q7 30 11 21 Q14 14 21 18 Q25 11 30 18 Q38 14 40 24 Q43 32 35 38 L34 49 Q30 56 26 45 L24 40 L21 48 Q16 55 14 47 Z',
    secondPremolar:
      'M15 37 Q9 31 13 22 Q16 16 23 19 Q29 15 35 22 Q39 31 33 38 L32 50 Q28 55 25 44 L23 40 L20 49 Q16 54 15 45 Z',
    firstPremolar:
      'M16 37 Q10 31 14 22 Q18 15 24 20 Q30 14 35 23 Q39 32 32 38 L31 49 Q27 55 24 43 L22 40 L19 49 Q15 54 15 45 Z',
    canine:
      'M17 37 Q10 29 15 20 Q19 13 24 19 Q29 13 34 20 Q39 29 31 38 L29 49 Q26 59 23 48 L20 54 Z',
    lateralIncisor:
      'M17 36 Q11 29 15 21 Q18 16 24 19 Q30 16 33 22 Q37 30 30 37 L29 49 Q26 56 23 47 L20 52 Z',
    centralIncisor:
      'M15 35 Q10 28 14 20 Q18 15 24 18 Q31 15 34 21 Q38 29 32 36 L30 49 Q27 56 24 47 L20 53 Z',
  }

  const toothShape = shapes[toothType] || shapes.centralIncisor
  const fill = TOOTH_FILL[condition] || '#9ca3af'

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => onClick(number)}
            aria-label={`${number} - ${t(`toothName.${toothType}`)}`}
            className={`group relative flex h-[76px] w-11 shrink-0 flex-col items-center justify-start rounded-lg transition-all hover:z-10 hover:scale-110 focus:outline-hidden focus:ring-2 focus:ring-primary ${
              isMissing ? 'opacity-40' : ''
            }`}
          >
            <svg
              viewBox="0 0 48 64"
              className="h-[56px] w-10 drop-shadow-sm transition-transform group-hover:drop-shadow-md"
              role="img"
              aria-hidden="true"
            >
              <g transform={isUpper ? undefined : 'rotate(180 24 32)'}>
                <path
                  d={toothShape}
                  fill={isMissing ? '#d1d5db' : fill}
                  stroke={isMissing ? '#6b7280' : '#806b5c'}
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                  strokeDasharray={isMissing ? '3 2' : undefined}
                />
                {!isMissing && (
                  <>
                    <path
                      d="M16 27 Q24 33 32 27"
                      fill="none"
                      stroke="white"
                      strokeOpacity=".48"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                    <path
                      d="M24 29 L24 36"
                      fill="none"
                      stroke="#ffffff"
                      strokeOpacity=".22"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  </>
                )}
              </g>
            </svg>

            <span className="mt-0.5 text-[10px] font-bold leading-none text-foreground">
              {number}
            </span>

            {activeEntry &&
              (activeEntry.mesial ||
                activeEntry.distal ||
                activeEntry.occlusal ||
                activeEntry.buccal ||
                activeEntry.lingual) && (
                <span className="absolute right-0 top-0 h-3 w-3 rounded-full border-2 border-background bg-yellow-400" />
              )}
          </button>
        </TooltipTrigger>
        <TooltipContent>
          <div className="text-sm">
            <p className="font-semibold">
              {number} - {t(`toothName.${toothType}`)}
            </p>
            <p className={isMissing ? 'text-muted-foreground' : ''}>
              {t.has(`condition.${condition}`) ? t(`condition.${condition}`) : condition}
              {activeEntry?.severity &&
                activeEntry.severity !== 'MILD' &&
                ` (${t.has(`severity.${activeEntry.severity}`) ? t(`severity.${activeEntry.severity}`) : activeEntry.severity})`}
            </p>
            {activeEntry?.notes && (
              <p className="mt-1 text-xs text-muted-foreground">{activeEntry.notes}</p>
            )}
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export function DentalChart({ patientId }: DentalChartProps) {
  const { toast } = useToast()
  const t = useTranslations('clinical.chart')
  const { formatDate } = useClinicFormatters()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [chartData, setChartData] = useState<Record<number, DentalChartEntry[]>>({})
  const [selectedTooth, setSelectedTooth] = useState<number | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  // Form state for new entry
  const [formCondition, setFormCondition] = useState('CARIES')
  const [formSeverity, setFormSeverity] = useState('MILD')
  const [formNotes, setFormNotes] = useState('')
  const [formSurfaces, setFormSurfaces] = useState({
    mesial: false,
    distal: false,
    occlusal: false,
    buccal: false,
    lingual: false,
  })

  const fetchChartData = useCallback(async () => {
    try {
      setLoading(true)
      const response = await fetch(`/api/dental-chart?patientId=${patientId}&isActive=true`)
      if (!response.ok) throw new Error('Failed to fetch dental chart')

      const data = await response.json()
      setChartData(data.chartData || {})
    } catch (error) {
      console.error('Error fetching dental chart:', error)
      toast({
        variant: 'destructive',
        title: t('toast.error'),
        description: t('toast.loadError'),
      })
    } finally {
      setLoading(false)
    }
  }, [patientId, toast, t])

  useEffect(() => {
    fetchChartData()
  }, [fetchChartData])

  const handleToothClick = (toothNumber: number) => {
    setSelectedTooth(toothNumber)
    const entries = chartData[toothNumber] || []
    const activeEntry = entries.find((e) => !e.resolvedDate)

    if (activeEntry) {
      setFormCondition(activeEntry.condition)
      setFormSeverity(activeEntry.severity)
      setFormNotes(activeEntry.notes || '')
      setFormSurfaces({
        mesial: activeEntry.mesial,
        distal: activeEntry.distal,
        occlusal: activeEntry.occlusal,
        buccal: activeEntry.buccal,
        lingual: activeEntry.lingual,
      })
    } else {
      setFormCondition('CARIES')
      setFormSeverity('MILD')
      setFormNotes('')
      setFormSurfaces({
        mesial: false,
        distal: false,
        occlusal: false,
        buccal: false,
        lingual: false,
      })
    }

    setDialogOpen(true)
  }

  const handleSaveEntry = async () => {
    if (!selectedTooth) return

    try {
      setSaving(true)

      const response = await fetch('/api/dental-chart', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          patientId,
          toothNumber: selectedTooth,
          condition: formCondition,
          severity: formSeverity,
          notes: formNotes || undefined,
          ...formSurfaces,
        }),
      })

      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || t('toast.saveError'))
      }

      toast({
        title: t('toast.successTitle'),
        description: t('toast.toothUpdated', { number: selectedTooth }),
      })

      setDialogOpen(false)
      fetchChartData()
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: t('toast.error'),
        description: error.message || t('toast.saveError'),
      })
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-[300px] w-full" />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent>
        {/* Legend */}
        <div className="mb-6 flex flex-wrap gap-2">
          {TOOTH_CONDITIONS.map((condition) => (
            <div key={condition.value} className="flex items-center gap-1 text-xs">
              <div className={`w-3 h-3 rounded ${condition.color}`} />
              <span>{t(`condition.${condition.value}`)}</span>
            </div>
          ))}
        </div>

        {/* Anatomical Dental Arch */}
        <div className="relative overflow-hidden rounded-xl bg-linear-to-b from-pink-50 to-pink-100 px-2 py-6 dark:from-pink-950/20 dark:to-pink-900/20 sm:px-6">
          <div className="text-center text-sm font-semibold text-muted-foreground">
            {t('upperJaw')}
          </div>

          {/* Upper arch */}
          <div className="relative mx-auto mt-3 flex max-w-[680px] justify-center">
            <div className="flex items-end justify-center gap-0">
              {UPPER_RIGHT.map((num, index) => (
                <div key={num} style={{
                  transform: `translateY(${Math.sin(((7 - index) / 7) * Math.PI / 2) * 25}px) rotate(${(7 - index) * 5}deg)`,
                }}>
                  <Tooth number={num} entries={chartData[num] || []} onClick={handleToothClick} isUpper={true} />
                </div>
              ))}
            </div>
            <div className="w-2 sm:w-5" />
            <div className="flex items-end justify-center gap-0">
              {UPPER_LEFT.map((num, index) => (
                <div key={num} style={{
                  transform: `translateY(${Math.sin((index / 7) * Math.PI / 2) * 25}px) rotate(-${index * 5}deg)`,
                }}>
                  <Tooth number={num} entries={chartData[num] || []} onClick={handleToothClick} isUpper={true} />
                </div>
              ))}
            </div>
          </div>

          {/* Center line */}
          <div className="relative mx-auto my-8 max-w-[90%] border-t-2 border-dashed border-pink-300/80 dark:border-pink-700/60">
            <span className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 bg-pink-100 px-3 text-xs text-muted-foreground dark:bg-pink-950">
              {t('midline')}
            </span>
          </div>

          {/* Lower arch */}
          <div className="relative mx-auto flex max-w-[680px] justify-center">
            <div className="flex items-start justify-center gap-0">
              {LOWER_RIGHT.map((num, index) => (
                <div key={num} style={{
                  transform: `translateY(${Math.sin(((7 - index) / 7) * Math.PI / 2) * 25}px) rotate(-${(7 - index) * 5}deg)`,
                }}>
                  <Tooth number={num} entries={chartData[num] || []} onClick={handleToothClick} isUpper={false} />
                </div>
              ))}
            </div>
            <div className="w-2 sm:w-5" />
            <div className="flex items-start justify-center gap-0">
              {LOWER_LEFT.map((num, index) => (
                <div key={num} style={{
                  transform: `translateY(${Math.sin((index / 7) * Math.PI / 2) * 25}px) rotate(${index * 5}deg)`,
                }}>
                  <Tooth number={num} entries={chartData[num] || []} onClick={handleToothClick} isUpper={false} />
                </div>
              ))}
            </div>
          </div>

          <div className="mt-3 text-center text-sm font-semibold text-muted-foreground">
            {t('lowerJaw')}
          </div>

          <div className="absolute left-2 top-2 text-xs text-muted-foreground">{t('q1')}</div>
          <div className="absolute right-2 top-2 text-xs text-muted-foreground">{t('q2')}</div>
          <div className="absolute bottom-2 left-2 text-xs text-muted-foreground">{t('q4')}</div>
          <div className="absolute bottom-2 right-2 text-xs text-muted-foreground">{t('q3')}</div>
        </div>

        {/* Summary section */}
        <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-4">
          <Card className="bg-green-50 dark:bg-green-950/20">
            <CardContent className="pt-4">
              <div className="text-2xl font-bold text-green-600">
                {32 -
                  Object.values(chartData)
                    .flat()
                    .filter(
                      (e) =>
                        !e.resolvedDate &&
                        (e.condition === 'MISSING' || e.condition === 'EXTRACTION')
                    ).length}
              </div>
              <div className="text-sm text-muted-foreground">{t('summary.present')}</div>
            </CardContent>
          </Card>
          <Card className="bg-red-50 dark:bg-red-950/20">
            <CardContent className="pt-4">
              <div className="text-2xl font-bold text-red-600">
                {
                  Object.values(chartData)
                    .flat()
                    .filter((e) => !e.resolvedDate && e.condition === 'CARIES').length
                }
              </div>
              <div className="text-sm text-muted-foreground">{t('summary.caries')}</div>
            </CardContent>
          </Card>
          <Card className="bg-blue-50 dark:bg-blue-950/20">
            <CardContent className="pt-4">
              <div className="text-2xl font-bold text-blue-600">
                {
                  Object.values(chartData)
                    .flat()
                    .filter((e) => !e.resolvedDate && e.condition === 'FILLED').length
                }
              </div>
              <div className="text-sm text-muted-foreground">{t('summary.filled')}</div>
            </CardContent>
          </Card>
          <Card className="bg-muted/50">
            <CardContent className="pt-4">
              <div className="text-2xl font-bold text-muted-foreground">
                {
                  Object.values(chartData)
                    .flat()
                    .filter(
                      (e) =>
                        !e.resolvedDate &&
                        (e.condition === 'MISSING' || e.condition === 'EXTRACTION')
                    ).length
                }
              </div>
              <div className="text-sm text-muted-foreground">{t('summary.missing')}</div>
            </CardContent>
          </Card>
        </div>

        {/* Tooth Detail Dialog */}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {t('dialog.title', {
                  number: selectedTooth ?? '',
                  name: selectedTooth ? t(`toothName.${TOOTH_NAME_KEYS[selectedTooth]}`) : '',
                })}
              </DialogTitle>
              <DialogDescription>{t('dialog.description')}</DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              {/* Condition */}
              <div className="space-y-2">
                <Label>{t('dialog.conditionLabel')}</Label>
                <Select value={formCondition} onValueChange={setFormCondition}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TOOTH_CONDITIONS.map((condition) => (
                      <SelectItem key={condition.value} value={condition.value}>
                        <div className="flex items-center gap-2">
                          <div className={`w-3 h-3 rounded ${condition.color}`} />
                          {t(`condition.${condition.value}`)}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Severity */}
              <div className="space-y-2">
                <Label>{t('dialog.severityLabel')}</Label>
                <Select value={formSeverity} onValueChange={setFormSeverity}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SEVERITY_VALUES.map((level) => (
                      <SelectItem key={level} value={level}>
                        {t(`severity.${level}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Surfaces affected */}
              <div className="space-y-2">
                <Label>{t('dialog.surfacesLabel')}</Label>
                <div className="flex flex-wrap gap-4">
                  {Object.entries(formSurfaces).map(([surface, checked]) => (
                    <div key={surface} className="flex items-center gap-2">
                      <Checkbox
                        id={surface}
                        checked={checked}
                        onCheckedChange={(value) =>
                          setFormSurfaces((prev) => ({ ...prev, [surface]: !!value }))
                        }
                      />
                      <label htmlFor={surface} className="text-sm">
                        {t(`surfaces.${surface}`)}
                      </label>
                    </div>
                  ))}
                </div>
              </div>

              {/* Notes */}
              <div className="space-y-2">
                <Label>{t('dialog.notesLabel')}</Label>
                <Textarea
                  placeholder={t('dialog.notesPlaceholder')}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                />
              </div>

              {/* History */}
              {selectedTooth && chartData[selectedTooth]?.length > 0 && (
                <div className="space-y-2">
                  <Label>{t('dialog.historyLabel')}</Label>
                  <div className="max-h-32 overflow-y-auto space-y-2">
                    {chartData[selectedTooth].map((entry) => (
                      <div
                        key={entry.id}
                        className={`text-sm p-2 rounded ${entry.resolvedDate ? 'bg-muted' : 'bg-blue-50 dark:bg-blue-950/20'}`}
                      >
                        <div className="flex justify-between">
                          <Badge variant={entry.resolvedDate ? 'outline' : 'default'}>
                            {t.has(`condition.${entry.condition}`)
                              ? t(`condition.${entry.condition}`)
                              : entry.condition}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {formatDate(entry.diagnosedDate)}
                          </span>
                        </div>
                        {entry.notes && (
                          <p className="text-xs text-muted-foreground mt-1">{entry.notes}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setDialogOpen(false)}>
                {t('dialog.cancel')}
              </Button>
              <Button onClick={handleSaveEntry} disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('dialog.save')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  )
}
