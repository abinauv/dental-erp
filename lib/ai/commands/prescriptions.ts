/**
 * Prescription and drug-catalogue commands for the AI assistant.
 */

import { prisma } from '@/lib/prisma'
import { findPatient, findDoctor, nextNumber } from './shared'

export async function execCreatePrescription(params: Record<string, string>, hospitalId: string) {
  const patient = await findPatient(hospitalId, params.patientName)
  if (!patient) return { success: false, message: `Patient "${params.patientName}" not found.` }

  const doctor = await findDoctor(hospitalId, params.doctorName)
  if (!doctor)
    return {
      success: false,
      message: params.doctorName
        ? `Doctor "${params.doctorName}" not found.`
        : 'No doctors available.',
    }

  const prescriptionNo = await nextNumber(hospitalId, 'prescription', 'RX')

  // Parse medications: expects comma-separated "name dosage frequency duration"
  const medLines = (params.medications || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
  const medications = medLines.map((line) => {
    const parts = line.split(' ')
    return {
      medicationName: parts[0] || line,
      dosage: parts[1] || 'As directed',
      frequency: parts[2] || 'Once daily',
      duration: parts[3] || '5 days',
      route: 'Oral',
    }
  })

  const prescription = await prisma.prescription.create({
    data: {
      hospitalId,
      prescriptionNo,
      patientId: patient.id,
      doctorId: doctor.id,
      diagnosis: params.diagnosis || undefined,
      notes: params.notes || undefined,
      medications: medications.length > 0 ? { create: medications } : undefined,
    },
  })

  return {
    success: true,
    message: `Prescription ${prescription.prescriptionNo} created for ${patient.firstName} ${patient.lastName} by Dr. ${doctor.firstName}. ${medications.length} medication(s) prescribed.`,
  }
}

// ---------------------------------------------------------------------------
// 7b. MEDICATIONS (Drug Catalog)
// ---------------------------------------------------------------------------

export async function execAddMedication(params: Record<string, string>, hospitalId: string) {
  if (!params.name) return { success: false, message: 'Medication name is required.' }

  const existing = await prisma.medication.findFirst({
    where: { hospitalId, name: { contains: params.name } },
  })
  if (existing) {
    return {
      success: false,
      message: `Medication "${existing.name}" already exists in your catalog.`,
    }
  }

  const medication = await prisma.medication.create({
    data: {
      hospitalId,
      name: params.name,
      genericName: params.genericName || undefined,
      category: params.category || undefined,
      form: params.form || undefined,
      strength: params.strength || undefined,
      manufacturer: params.manufacturer || undefined,
      defaultDosage: params.defaultDosage || undefined,
      defaultFrequency: params.defaultFrequency || undefined,
      defaultDuration: params.defaultDuration || undefined,
    },
  })

  return {
    success: true,
    message: `Medication "${medication.name}"${params.strength ? ` ${params.strength}` : ''} added to the drug catalog${params.category ? ` under ${params.category}` : ''}.`,
  }
}

export async function execSearchMedications(params: Record<string, string>, hospitalId: string) {
  const where: any = { hospitalId, isActive: true }
  if (params.query) {
    where.OR = [
      { name: { contains: params.query } },
      { genericName: { contains: params.query } },
      { manufacturer: { contains: params.query } },
    ]
  }
  if (params.category) where.category = params.category

  const medications = await prisma.medication.findMany({
    where,
    select: {
      name: true,
      genericName: true,
      category: true,
      form: true,
      strength: true,
      defaultDosage: true,
      defaultFrequency: true,
      defaultDuration: true,
    },
    orderBy: { name: 'asc' },
    take: 20,
  })

  return {
    success: true,
    count: medications.length,
    medications: medications.map((m) => ({
      name: m.name,
      generic: m.genericName,
      category: m.category,
      formStrength: [m.form, m.strength].filter(Boolean).join(' '),
      defaultRx:
        [m.defaultDosage, m.defaultFrequency, m.defaultDuration].filter(Boolean).join(', ') || '—',
    })),
  }
}

export async function execShowPrescriptions(params: Record<string, string>, hospitalId: string) {
  const where: any = { hospitalId }
  if (params.patientName) {
    const patient = await findPatient(hospitalId, params.patientName)
    if (patient) where.patientId = patient.id
  }
  if (params.doctorName) {
    const doctor = await findDoctor(hospitalId, params.doctorName)
    if (doctor) where.doctorId = doctor.id
  }

  const prescriptions = await prisma.prescription.findMany({
    where,
    include: {
      patient: { select: { firstName: true, lastName: true } },
      doctor: { select: { firstName: true, lastName: true } },
      medications: {
        select: { medicationName: true, dosage: true, frequency: true, duration: true },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 15,
  })

  return {
    success: true,
    count: prescriptions.length,
    prescriptions: prescriptions.map((rx) => ({
      prescriptionNo: rx.prescriptionNo,
      patient: `${rx.patient.firstName} ${rx.patient.lastName}`,
      doctor: `Dr. ${rx.doctor.firstName} ${rx.doctor.lastName}`,
      diagnosis: rx.diagnosis || '—',
      medications: rx.medications
        .map((m) => `${m.medicationName} ${m.dosage} ${m.frequency} × ${m.duration}`)
        .join('; '),
      date: rx.createdAt.toISOString().split('T')[0],
    })),
  }
}

// ---------------------------------------------------------------------------
// 8. STAFF
// ---------------------------------------------------------------------------
