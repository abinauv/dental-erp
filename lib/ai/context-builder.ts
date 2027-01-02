/**
 * Assembles runtime context for AI prompts by querying the database.
 */

import { seesCharges } from '@/lib/patient-privacy'
import { prisma } from '@/lib/prisma'
import { medicalAccess, medicalHistoryFor, medicalNotes } from '@/lib/medical-history'

export interface AIContext {
  hospital: { id: string; name: string; plan: string }
  user: { id: string; name: string; role: string }
  patient?: {
    id: string
    patientId: string
    name: string
    age?: number | null
    gender?: string | null
    /** The medical history, as far as the user's role sees it (lib/medical-history) */
    medical: string
    currentMedications?: string | null
    outstandingBalance: number
    treatmentPlans: { title: string; status: string }[]
    recentVisits: { date: string; type: string }[]
    riskScore?: number
  }
  currentPage?: string
}

export async function buildContext(params: {
  hospitalId: string
  userId: string
  userName: string
  userRole: string
  hospitalName: string
  hospitalPlan: string
  patientId?: string | null
  currentPage?: string
}): Promise<AIContext> {
  const ctx: AIContext = {
    hospital: { id: params.hospitalId, name: params.hospitalName, plan: params.hospitalPlan },
    user: { id: params.userId, name: params.userName, role: params.userRole },
    currentPage: params.currentPage,
  }

  if (params.patientId) {
    const patient = await prisma.patient.findUnique({
      where: { id: params.patientId, hospitalId: params.hospitalId },
      include: {
        medicalHistory: true,
        treatmentPlans: { orderBy: { createdAt: 'desc' }, take: 5 },
        appointments: {
          where: { status: { in: ['COMPLETED'] } },
          orderBy: { scheduledDate: 'desc' },
          take: 5,
        },
        invoices: {
          where: { status: { in: ['PENDING', 'PARTIALLY_PAID', 'OVERDUE'] } },
        },
      },
    })

    if (patient) {
      const user = medicalAccess(params.userRole)
      const { medicalHistory } = medicalHistoryFor(patient.medicalHistory, params.userRole)

      ctx.patient = {
        id: patient.id,
        patientId: patient.patientId,
        name: `${patient.firstName} ${patient.lastName}`,
        age: patient.age,
        gender: patient.gender,
        medical: medicalNotes(medicalHistory, user),
        currentMedications: medicalHistory?.currentMedications,
        outstandingBalance: seesCharges(params.userRole)
          ? patient.invoices.reduce((sum, inv) => sum + Number(inv.balanceAmount), 0)
          : 0,
        // What is planned for the patient says what they have
        treatmentPlans: (user === 'full' ? patient.treatmentPlans : []).map((tp) => ({
          title: tp.title,
          status: tp.status,
        })),
        recentVisits: patient.appointments.map((a) => ({
          date: a.scheduledDate.toISOString().split('T')[0],
          type: a.appointmentType,
        })),
      }

      // The latest risk score, which comes from the medical history
      if (user === 'full') {
        const risk = await prisma.patientRiskScore.findFirst({
          where: { patientId: patient.id },
          orderBy: { calculatedAt: 'desc' },
        })
        if (risk) ctx.patient.riskScore = risk.overallScore
      }
    }
  }

  return ctx
}

/**
 * Serialize AIContext into a compact string for injection into prompts.
 */
export function serializeContext(ctx: AIContext): string {
  const lines: string[] = [
    `Hospital: ${ctx.hospital.name} (Plan: ${ctx.hospital.plan})`,
    `Logged-in user: ${ctx.user.name} (Role: ${ctx.user.role})`,
  ]

  if (ctx.patient) {
    lines.push('')
    lines.push(`Patient: ${ctx.patient.name} | ID: ${ctx.patient.patientId}`)
    if (ctx.patient.age)
      lines.push(`  Age: ${ctx.patient.age}, Gender: ${ctx.patient.gender || 'N/A'}`)
    lines.push(`  Medical history: ${ctx.patient.medical}`)
    if (ctx.patient.currentMedications)
      lines.push(`  Current medications: ${ctx.patient.currentMedications}`)
    if (ctx.patient.outstandingBalance > 0)
      lines.push(
        `  Outstanding balance: ₹${ctx.patient.outstandingBalance.toLocaleString('en-IN')}`
      )
    if (ctx.patient.riskScore !== undefined)
      lines.push(`  Risk score: ${ctx.patient.riskScore}/100`)
    if (ctx.patient.treatmentPlans.length > 0)
      lines.push(
        `  Treatment plans: ${ctx.patient.treatmentPlans.map((tp) => `${tp.title} (${tp.status})`).join(', ')}`
      )
  }

  if (ctx.currentPage) lines.push(`\nCurrent page: ${ctx.currentPage}`)

  return lines.join('\n')
}
