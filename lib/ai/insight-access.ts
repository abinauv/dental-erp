import type { Prisma } from '@/lib/generated/prisma/client'
import { MEDICAL_ROLES } from '@/lib/medical-history'
import { opensBilling, seesCharges } from '@/lib/patient-privacy'

/**
 * Who reads which AI insight, and which notice of a nightly job.
 *
 * Nothing can be cut out of a finished text. So each one counts by where it came
 * from, which says what it may be about, and people get it only if their menus
 * show all of that. The category doesn't decide: the model is given the figures
 * of the whole clinic at once, and can write any of them under any label.
 *
 * Whatever writes an insight says where it comes from, with insightData. Without
 * that, only admins see it.
 */
type Area = 'money' | 'stock' | 'lab' | 'patient' | 'clinic'

/** As the menu has it (config/nav.ts). */
const READS: Readonly<Record<Area, (role: string) => boolean>> = {
  /** Billing or Reports */
  money: seesCharges,
  /** Inventory */
  stock: (role) => role === 'ADMIN',
  /** Lab Orders */
  lab: (role) => ['ADMIN', 'DOCTOR', 'LAB_TECH'].includes(role),
  /** A patient by name: for those who see what the patient is treated for */
  patient: (role) => MEDICAL_ROLES.includes(role),
  /** How many appointments or patients, without names */
  clinic: () => true,
}

const EVERYTHING = Object.keys(READS) as Area[]

const SOURCES = {
  analysis: EVERYTHING,
  briefing: EVERYTHING,
  inventory: ['stock'],
  recall: ['clinic'],
  'treatment.completed': ['patient', 'money'],
  'appointment.no_show': ['patient'],
  'inventory.below_reorder': ['stock'],
  'lab_order.delayed': ['lab'],
  'payment.received': ['money'],
  'patient.created': ['patient'],
} satisfies Record<string, Area[]>

export type InsightSource = keyof typeof SOURCES

/** What is kept with an insight: where it came from, and what it was written from. */
export function insightData(source: InsightSource, details: unknown): Prisma.InputJsonObject {
  return { source, details: details as Prisma.InputJsonValue }
}

/**
 * Insights from before their source was kept. All but the analysis have a title
 * of their own. They expire within a week, so this can go in a later version.
 */
const EARLIER: [category: string, title: RegExp, source: InsightSource][] = [
  ['PATIENT', /^Patient Recall Required$/, 'recall'],
  ['REVENUE', /^Treatment Completed — Invoice Recommended$/, 'treatment.completed'],
  ['PATIENT', /^Appointment No-Show — Re-engagement$/, 'appointment.no_show'],
  ['OPERATIONAL', /^Lab Order Delayed$/, 'lab_order.delayed'],
  ['REVENUE', /^Large Payment Received$/, 'payment.received'],
  ['PATIENT', /^New Patient: /, 'patient.created'],
]

type Saved = { category: string; title: string; data: unknown }

function sourceOf({ category, title, data }: Saved): string | undefined {
  if (!data || typeof data !== 'object') return undefined
  if ('source' in data && 'details' in data) return String(data.source)
  // The analysis, whose titles the model wrote: they could be any of these.
  if ('invoiceSummary' in data) return undefined
  return EARLIER.find(([of, name]) => of === category && name.test(title))?.[2]
}

const mayReadSource = (source: string, role: string) =>
  Object.hasOwn(SOURCES, source) &&
  SOURCES[source as InsightSource].every((area) => READS[area](role))

export function mayReadInsight(insight: Saved, role: string): boolean {
  return role === 'ADMIN' || mayReadSource(sourceOf(insight) ?? '', role)
}

/**
 * The notifications that a person with this role may read. The nightly jobs send
 * theirs to someone who may, but a role can change afterwards.
 */
export function readableNotices(role: string): Prisma.NotificationWhereInput {
  if (role === 'ADMIN') return {}
  const limited = ['AIInsight', ...(opensBilling(role) ? [] : ['Invoice', 'PaymentPlan'])]
  return {
    OR: [
      { entityType: null },
      { entityType: { notIn: limited } },
      {
        entityType: 'AIInsight',
        entityId: { in: Object.keys(SOURCES).filter((source) => mayReadSource(source, role)) },
      },
    ],
  }
}
