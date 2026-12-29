/**
 * Row importers for the data-import flow, one per entity type.
 *
 * These used to live at the bottom of app/api/data-import/commit/route.ts,
 * which meant the route file was 878 lines of two different jobs: HTTP
 * orchestration, and the per-entity import rules. They are their own module now
 * and are reached through the {@link IMPORT_RUNNERS} table, so adding an
 * importable entity type is a new importer plus one entry, not an edit to the
 * route handler's switch.
 */

import { prisma } from '@/lib/prisma'
import bcrypt from 'bcryptjs'
import { randomBytes } from 'crypto'
import { syncCredentialAccount } from '@/lib/auth-credentials'

// ---------------------------------------------------------------------------
// ID generation helpers (following existing patterns in the codebase)
// ---------------------------------------------------------------------------
async function generateId(
  hospitalId: string,
  model: string,
  prefix: string,
  field: string
): Promise<string> {
  const year = new Date().getFullYear()
  const idPrefix = `${prefix}${year}`

  const existing = await (prisma as any)[model].findFirst({
    where: { hospitalId, [field]: { startsWith: idPrefix } },
    orderBy: { [field]: 'desc' },
    select: { [field]: true },
  })

  if (existing) {
    const lastNum = parseInt(existing[field].replace(idPrefix, ''), 10) || 0
    return `${idPrefix}${String(lastNum + 1).padStart(5, '0')}`
  }
  return `${idPrefix}00001`
}

// ---------------------------------------------------------------------------
// Entity-specific import functions
// ---------------------------------------------------------------------------

async function importPatients(
  hospitalId: string,
  rows: Record<string, any>[],
  skipErrors: boolean,
  errors: { row: number; message: string }[]
) {
  let successCount = 0,
    errorCount = 0

  for (const row of rows) {
    try {
      const patientId =
        row.patientId || (await generateId(hospitalId, 'patient', 'PAT', 'patientId'))

      // Handle name splitting: if firstName contains space and no lastName, split it
      let firstName = row.firstName || ''
      let lastName = row.lastName || ''
      if (firstName && !lastName && firstName.includes(' ')) {
        const parts = firstName.split(' ')
        firstName = parts[0]
        lastName = parts.slice(1).join(' ')
      }

      if (!firstName || !row.phone) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: 'Missing required: firstName or phone' })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Missing firstName or phone`)
      }

      await prisma.patient.create({
        data: {
          hospitalId,
          patientId,
          firstName,
          lastName: lastName || '.',
          phone: row.phone,
          email: row.email || undefined,
          dateOfBirth: row.dateOfBirth || undefined,
          age: row.age || undefined,
          gender: row.gender || undefined,
          bloodGroup: row.bloodGroup || undefined,
          address: row.address || undefined,
          city: row.city || undefined,
          state: row.state || undefined,
          pincode: row.pincode || undefined,
          occupation: row.occupation || undefined,
          referredBy: row.referredBy || undefined,
          alternatePhone: row.alternatePhone || undefined,
          aadharNumber: row.aadharNumber || undefined,
          emergencyContactName: row.emergencyContactName || undefined,
          emergencyContactPhone: row.emergencyContactPhone || undefined,
          emergencyContactRelation: row.emergencyContactRelation || undefined,
        },
      })
      successCount++
    } catch (err: any) {
      if (skipErrors) {
        errorCount++
        errors.push({ row: row._rowNum, message: err.message })
      } else {
        throw err
      }
    }
  }
  return { successCount, errorCount }
}

export interface StaffCredential {
  name: string
  email: string
  temporaryPassword: string
}

const STAFF_ROLES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'LAB_TECH', 'ACCOUNTANT']

// "Lab Tech", "lab-tech" and "LAB_TECH" all mean LAB_TECH. Anything that isn't
// one of the app's roles (e.g. "Nurse") becomes RECEPTIONIST.
function normalizeStaffRole(value: unknown): string {
  const role = String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_')
  return STAFF_ROLES.includes(role) ? role : 'RECEPTIONIST'
}

async function importStaff(
  hospitalId: string,
  rows: Record<string, any>[],
  skipErrors: boolean,
  errors: { row: number; message: string }[],
  credentials: StaffCredential[]
) {
  let successCount = 0,
    errorCount = 0

  for (const row of rows) {
    try {
      let firstName = row.firstName || ''
      let lastName = row.lastName || ''
      if (firstName && !lastName && firstName.includes(' ')) {
        const parts = firstName.split(' ')
        firstName = parts[0]
        lastName = parts.slice(1).join(' ')
      }

      if (!firstName || !row.email || !row.phone) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: 'Missing required: firstName, email, or phone' })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Missing firstName, email, or phone`)
      }

      // Check if email already exists
      const existingUser = await prisma.user.findUnique({ where: { email: row.email } })
      if (existingUser) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: `Email ${row.email} already exists` })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Email ${row.email} already exists`)
      }

      const employeeId =
        row.employeeId || (await generateId(hospitalId, 'staff', 'EMP', 'employeeId'))
      // 72 random bits, URL-safe so it survives copy and paste.
      const tempPassword = randomBytes(9).toString('base64url')
      const hashedPassword = await bcrypt.hash(tempPassword, 10)
      const role = normalizeStaffRole(row.role)

      await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            hospitalId,
            email: row.email,
            name: `${firstName} ${lastName}`.trim(),
            phone: row.phone,
            password: hashedPassword,
            role: role as any,
            mustChangePassword: true,
          },
        })
        await syncCredentialAccount(tx, user.id, hashedPassword)

        await tx.staff.create({
          data: {
            hospitalId,
            userId: user.id,
            employeeId,
            firstName,
            lastName: lastName || '.',
            phone: row.phone,
            email: row.email,
            dateOfBirth: row.dateOfBirth || undefined,
            gender: row.gender || undefined,
            qualification: row.qualification || undefined,
            specialization: row.specialization || undefined,
            licenseNumber: row.licenseNumber || undefined,
            joiningDate: row.joiningDate || undefined,
            salary: row.salary || undefined,
            address: row.address || undefined,
            city: row.city || undefined,
            state: row.state || undefined,
            pincode: row.pincode || undefined,
            aadharNumber: row.aadharNumber || undefined,
            panNumber: row.panNumber || undefined,
          },
        })
      })
      credentials.push({
        name: `${firstName} ${lastName}`.trim(),
        email: row.email,
        temporaryPassword: tempPassword,
      })
      successCount++
    } catch (err: any) {
      if (skipErrors) {
        errorCount++
        errors.push({ row: row._rowNum, message: err.message })
      } else {
        throw err
      }
    }
  }
  return { successCount, errorCount }
}

async function importAppointments(
  hospitalId: string,
  rows: Record<string, any>[],
  skipErrors: boolean,
  errors: { row: number; message: string }[]
) {
  let successCount = 0,
    errorCount = 0

  // Pre-load lookups
  const patients = await prisma.patient.findMany({
    where: { hospitalId },
    select: { id: true, patientId: true, phone: true, firstName: true, lastName: true },
  })
  const patientLookup = new Map<string, string>()
  patients.forEach((p) => {
    patientLookup.set(p.patientId, p.id)
    patientLookup.set(p.phone, p.id)
    patientLookup.set(`${p.firstName} ${p.lastName}`.toLowerCase(), p.id)
  })

  const staff = await prisma.staff.findMany({
    where: { hospitalId },
    select: { id: true, employeeId: true, firstName: true, lastName: true },
  })
  const staffLookup = new Map<string, string>()
  staff.forEach((s) => {
    staffLookup.set(s.employeeId, s.id)
    staffLookup.set(`${s.firstName} ${s.lastName}`.toLowerCase(), s.id)
    staffLookup.set(s.firstName.toLowerCase(), s.id)
  })

  for (const row of rows) {
    try {
      const patientId =
        patientLookup.get(row.patientRef) || patientLookup.get(row.patientRef?.toLowerCase?.())
      if (!patientId) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: `Patient "${row.patientRef}" not found` })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Patient "${row.patientRef}" not found`)
      }

      const doctorId =
        staffLookup.get(row.doctorRef) || staffLookup.get(row.doctorRef?.toLowerCase?.())
      if (!doctorId) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: `Doctor "${row.doctorRef}" not found` })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Doctor "${row.doctorRef}" not found`)
      }

      if (!row.scheduledDate || !row.scheduledTime) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: 'Missing scheduledDate or scheduledTime' })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Missing scheduledDate or scheduledTime`)
      }

      const appointmentNo =
        row.appointmentNo || (await generateId(hospitalId, 'appointment', 'APT', 'appointmentNo'))

      await prisma.appointment.create({
        data: {
          hospitalId,
          appointmentNo,
          patientId,
          doctorId,
          scheduledDate: row.scheduledDate,
          scheduledTime: row.scheduledTime,
          duration: row.duration || 30,
          appointmentType: row.appointmentType || undefined,
          status: row.status || 'COMPLETED',
          chiefComplaint: row.chiefComplaint || undefined,
          notes: row.notes || undefined,
          chairNumber: row.chairNumber || undefined,
        },
      })
      successCount++
    } catch (err: any) {
      if (skipErrors) {
        errorCount++
        errors.push({ row: row._rowNum, message: err.message })
      } else {
        throw err
      }
    }
  }
  return { successCount, errorCount }
}

async function importTreatments(
  hospitalId: string,
  rows: Record<string, any>[],
  skipErrors: boolean,
  errors: { row: number; message: string }[]
) {
  let successCount = 0,
    errorCount = 0

  // Pre-load lookups
  const patients = await prisma.patient.findMany({
    where: { hospitalId },
    select: { id: true, patientId: true, phone: true, firstName: true, lastName: true },
  })
  const patientLookup = new Map<string, string>()
  patients.forEach((p) => {
    patientLookup.set(p.patientId, p.id)
    patientLookup.set(p.phone, p.id)
    patientLookup.set(`${p.firstName} ${p.lastName}`.toLowerCase(), p.id)
  })

  const staffList = await prisma.staff.findMany({
    where: { hospitalId },
    select: { id: true, employeeId: true, firstName: true, lastName: true },
  })
  const staffLookup = new Map<string, string>()
  staffList.forEach((s) => {
    staffLookup.set(s.employeeId, s.id)
    staffLookup.set(`${s.firstName} ${s.lastName}`.toLowerCase(), s.id)
    staffLookup.set(s.firstName.toLowerCase(), s.id)
  })

  const procedures = await prisma.procedure.findMany({
    where: { hospitalId },
    select: { id: true, name: true, code: true },
  })
  const procLookup = new Map<string, string>()
  procedures.forEach((p) => {
    procLookup.set(p.name.toLowerCase(), p.id)
    if (p.code) procLookup.set(p.code.toLowerCase(), p.id)
  })

  for (const row of rows) {
    try {
      const patientId =
        patientLookup.get(row.patientRef) || patientLookup.get(row.patientRef?.toLowerCase?.())
      if (!patientId) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: `Patient "${row.patientRef}" not found` })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Patient not found`)
      }

      const doctorId =
        staffLookup.get(row.doctorRef) || staffLookup.get(row.doctorRef?.toLowerCase?.())
      if (!doctorId) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: `Doctor "${row.doctorRef}" not found` })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Doctor not found`)
      }

      const procedureId = procLookup.get(row.procedureRef?.toLowerCase?.())
      if (!procedureId) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: `Procedure "${row.procedureRef}" not found` })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Procedure not found`)
      }

      if (row.cost === null || row.cost === undefined) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: 'Cost is required' })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Cost is required`)
      }

      const treatmentNo =
        row.treatmentNo || (await generateId(hospitalId, 'treatment', 'TRT', 'treatmentNo'))

      await prisma.treatment.create({
        data: {
          hospitalId,
          treatmentNo,
          patientId,
          doctorId,
          procedureId,
          cost: row.cost,
          toothNumbers: row.toothNumbers || undefined,
          diagnosis: row.diagnosis || undefined,
          findings: row.findings || undefined,
          procedureNotes: row.procedureNotes || undefined,
          status: row.status || 'COMPLETED',
          startTime: row.startTime || undefined,
          endTime: row.endTime || undefined,
        },
      })
      successCount++
    } catch (err: any) {
      if (skipErrors) {
        errorCount++
        errors.push({ row: row._rowNum, message: err.message })
      } else {
        throw err
      }
    }
  }
  return { successCount, errorCount }
}

async function importInvoices(
  hospitalId: string,
  rows: Record<string, any>[],
  skipErrors: boolean,
  errors: { row: number; message: string }[]
) {
  let successCount = 0,
    errorCount = 0

  const patients = await prisma.patient.findMany({
    where: { hospitalId },
    select: { id: true, patientId: true, phone: true, firstName: true, lastName: true },
  })
  const patientLookup = new Map<string, string>()
  patients.forEach((p) => {
    patientLookup.set(p.patientId, p.id)
    patientLookup.set(p.phone, p.id)
    patientLookup.set(`${p.firstName} ${p.lastName}`.toLowerCase(), p.id)
  })

  for (const row of rows) {
    try {
      const patientId =
        patientLookup.get(row.patientRef) || patientLookup.get(row.patientRef?.toLowerCase?.())
      if (!patientId) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: `Patient "${row.patientRef}" not found` })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Patient not found`)
      }

      const invoiceNo =
        row.invoiceNo || (await generateId(hospitalId, 'invoice', 'INV', 'invoiceNo'))
      const subtotal = row.subtotal ?? 0
      const totalAmount = row.totalAmount ?? subtotal
      const paidAmount = row.paidAmount ?? 0
      const balanceAmount = row.balanceAmount ?? totalAmount - paidAmount
      const taxableAmount = row.taxableAmount ?? subtotal
      const cgstAmount = row.cgstAmount ?? 0
      const sgstAmount = row.sgstAmount ?? 0
      // Scalar tax total for the country-agnostic model; imported rows are
      // historical GST, so derive it from the legacy columns.
      const taxAmount = Math.round((Number(cgstAmount) + Number(sgstAmount)) * 100) / 100

      await prisma.invoice.create({
        data: {
          hospitalId,
          invoiceNo,
          patientId,
          subtotal,
          totalAmount,
          paidAmount,
          balanceAmount,
          taxableAmount,
          cgstAmount,
          sgstAmount,
          taxAmount,
          discountAmount: row.discountAmount || 0,
          status:
            row.status ||
            (paidAmount >= totalAmount ? 'PAID' : paidAmount > 0 ? 'PARTIALLY_PAID' : 'PENDING'),
          dueDate: row.dueDate || undefined,
          notes: row.notes || undefined,
        },
      })
      successCount++
    } catch (err: any) {
      if (skipErrors) {
        errorCount++
        errors.push({ row: row._rowNum, message: err.message })
      } else {
        throw err
      }
    }
  }
  return { successCount, errorCount }
}

async function importPayments(
  hospitalId: string,
  rows: Record<string, any>[],
  skipErrors: boolean,
  errors: { row: number; message: string }[]
) {
  let successCount = 0,
    errorCount = 0

  const invoices = await prisma.invoice.findMany({
    where: { hospitalId },
    select: { id: true, invoiceNo: true },
  })
  const invoiceLookup = new Map<string, string>()
  invoices.forEach((inv) => {
    invoiceLookup.set(inv.invoiceNo, inv.id)
    invoiceLookup.set(inv.invoiceNo.toLowerCase(), inv.id)
  })

  for (const row of rows) {
    try {
      const invoiceId =
        invoiceLookup.get(row.invoiceRef) || invoiceLookup.get(row.invoiceRef?.toLowerCase?.())
      if (!invoiceId) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: `Invoice "${row.invoiceRef}" not found` })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Invoice not found`)
      }

      if (!row.amount || !row.paymentMethod) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: 'Amount and paymentMethod are required' })
          continue
        }
        throw new Error(`Row ${row._rowNum}: Amount and paymentMethod are required`)
      }

      const paymentNo =
        row.paymentNo || (await generateId(hospitalId, 'payment', 'PAY', 'paymentNo'))

      await prisma.payment.create({
        data: {
          hospitalId,
          paymentNo,
          invoiceId,
          amount: row.amount,
          paymentMethod: row.paymentMethod,
          paymentDate: row.paymentDate || new Date(),
          transactionId: row.transactionId || undefined,
          bankName: row.bankName || undefined,
          chequeNumber: row.chequeNumber || undefined,
          upiId: row.upiId || undefined,
          status: row.status || 'COMPLETED',
          notes: row.notes || undefined,
        },
      })
      successCount++
    } catch (err: any) {
      if (skipErrors) {
        errorCount++
        errors.push({ row: row._rowNum, message: err.message })
      } else {
        throw err
      }
    }
  }
  return { successCount, errorCount }
}

async function importInventory(
  hospitalId: string,
  rows: Record<string, any>[],
  skipErrors: boolean,
  errors: { row: number; message: string }[]
) {
  let successCount = 0,
    errorCount = 0

  for (const row of rows) {
    try {
      if (!row.name || !row.unit || row.purchasePrice === null || row.purchasePrice === undefined) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: 'name, unit, and purchasePrice are required' })
          continue
        }
        throw new Error(`Row ${row._rowNum}: name, unit, and purchasePrice are required`)
      }

      const sku = row.sku || (await generateId(hospitalId, 'inventoryItem', 'SKU', 'sku'))

      // Check for duplicate SKU
      const existing = await prisma.inventoryItem.findFirst({
        where: { hospitalId, sku },
      })
      if (existing) {
        if (skipErrors) {
          errorCount++
          errors.push({ row: row._rowNum, message: `SKU "${sku}" already exists` })
          continue
        }
        throw new Error(`Row ${row._rowNum}: SKU "${sku}" already exists`)
      }

      await prisma.inventoryItem.create({
        data: {
          hospitalId,
          sku,
          name: row.name,
          unit: row.unit,
          purchasePrice: row.purchasePrice,
          sellingPrice: row.sellingPrice || undefined,
          currentStock: row.currentStock ?? 0,
          minimumStock: row.minimumStock ?? 10,
          reorderLevel: row.reorderLevel ?? 20,
          manufacturer: row.manufacturer || undefined,
          description: row.description || undefined,
          storageLocation: row.storageLocation || undefined,
          storageConditions: row.storageConditions || undefined,
        },
      })
      successCount++
    } catch (err: any) {
      if (skipErrors) {
        errorCount++
        errors.push({ row: row._rowNum, message: err.message })
      } else {
        throw err
      }
    }
  }
  return { successCount, errorCount }
}

// ---------------------------------------------------------------------------
// Registry: entity type -> importer
// ---------------------------------------------------------------------------

/** One validation problem found in a row, reported back to the admin. */
export interface ImportError {
  row: number
  message: string
}

/** Everything an importer needs. Assembled by the route once per request. */
export interface ImportRun {
  hospitalId: string
  rows: Record<string, any>[]
  skipErrorRows: boolean
  importErrors: ImportError[]
  /** Filled by the staff importer with the temporary passwords it generated. */
  credentials: StaffCredential[]
}

export interface ImportCounts {
  successCount: number
  errorCount: number
}

export type ImportRunner = (run: ImportRun) => Promise<ImportCounts>

/**
 * The entity types this flow can import.
 *
 * A key here is the contract: `/api/data-import/commit` refuses a job whose
 * entityType is not in this table instead of silently importing nothing.
 */
export const IMPORT_RUNNERS: Readonly<Record<string, ImportRunner>> = {
  patients: ({ hospitalId, rows, skipErrorRows, importErrors }) =>
    importPatients(hospitalId, rows, skipErrorRows, importErrors),

  staff: ({ hospitalId, rows, skipErrorRows, importErrors, credentials }) =>
    importStaff(hospitalId, rows, skipErrorRows, importErrors, credentials),

  appointments: ({ hospitalId, rows, skipErrorRows, importErrors }) =>
    importAppointments(hospitalId, rows, skipErrorRows, importErrors),

  treatments: ({ hospitalId, rows, skipErrorRows, importErrors }) =>
    importTreatments(hospitalId, rows, skipErrorRows, importErrors),

  invoices: ({ hospitalId, rows, skipErrorRows, importErrors }) =>
    importInvoices(hospitalId, rows, skipErrorRows, importErrors),

  payments: ({ hospitalId, rows, skipErrorRows, importErrors }) =>
    importPayments(hospitalId, rows, skipErrorRows, importErrors),

  inventory: ({ hospitalId, rows, skipErrorRows, importErrors }) =>
    importInventory(hospitalId, rows, skipErrorRows, importErrors),
}
