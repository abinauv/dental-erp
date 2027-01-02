import { NextRequest, NextResponse } from 'next/server'
import { getStorage, toStorageKey } from '@/lib/storage'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'
import { PaymentNumbers } from '@/lib/payment-number'
import { fileDates } from '@/lib/import/dates'
import { parseFile } from '@/lib/import/parsers'
import { ENTITY_SCHEMAS, coerceValue } from '@/lib/import/schema-definitions'
import { hashPassword } from '@/lib/password-hash'
import { randomBytes } from 'crypto'
import { logger } from '@/lib/logger'
import { syncCredentialAccount } from '@/lib/auth-credentials'
import { translateError } from '@/lib/i18n/api-messages'
import { RowProblem, writeRows, type ImportRow, type RowError } from '@/lib/import/write-rows'

export async function POST(req: NextRequest) {
  const { error, session, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId)
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )

  try {
    const { jobId, mapping, editedRows, skipErrorRows = false } = await req.json()
    if (!jobId)
      return NextResponse.json(
        { error: await translateError('jobId is required') },
        { status: 400 }
      )
    if (!mapping)
      return NextResponse.json(
        { error: await translateError('mapping is required') },
        { status: 400 }
      )

    // Load job
    const job = await prisma.dataImportJob.findFirst({
      where: { id: jobId, hospitalId },
    })
    if (!job)
      return NextResponse.json(
        { error: await translateError('Import job not found') },
        { status: 404 }
      )

    // Mark signoff
    await prisma.dataImportJob.update({
      where: { id: jobId },
      data: { signedOffAt: new Date(), status: 'IMPORTING' },
    })

    // Re-parse full file — see the note in validate/route.ts about legacy keys.
    const { body: buffer } = await getStorage().get(toStorageKey(job.filePath))
    const parsed = await parseFile(buffer, job.fileType)

    const schema = ENTITY_SCHEMAS[job.entityType]

    // Build reverse mapping
    const reverseMap: Record<string, string> = {}
    for (const [sourceCol, targetField] of Object.entries(mapping)) {
      if (targetField) reverseMap[targetField as string] = sourceCol
    }

    // How each column of dates is written
    const clinic = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { country: true },
    })
    const dates = fileDates(schema.fields, parsed.rows, reverseMap, clinic?.country)

    // Transform all rows
    const transformedRows: Record<string, any>[] = []
    for (let i = 0; i < parsed.rows.length; i++) {
      const sourceRow = parsed.rows[i]
      const edits = editedRows?.[i]
      const row: Record<string, any> = { _rowNum: i + 1 }

      for (const field of schema.fields) {
        const sourceCol = reverseMap[field.name]
        let rawValue = ''
        if (edits && edits[field.name] !== undefined) {
          rawValue = edits[field.name]
        } else if (sourceCol && sourceRow[sourceCol] !== undefined) {
          rawValue = sourceRow[sourceCol]
        }
        const { value } = coerceValue(rawValue, field, dates[field.name]?.order)
        row[field.name] = value
      }
      transformedRows.push(row)
    }

    // Import based on entity type
    let successCount = 0
    let errorCount = 0
    const importErrors: { row: number; message: string }[] = []
    // Temporary passwords for imported staff. Returned once in this response
    // (the only place they exist in plain text) so the admin can hand them out.
    const credentials: StaffCredential[] = []

    try {
      switch (job.entityType) {
        case 'patients':
          ;({ successCount, errorCount } = await importPatients(
            hospitalId,
            transformedRows,
            skipErrorRows,
            importErrors
          ))
          break
        case 'staff':
          ;({ successCount, errorCount } = await importStaff(
            hospitalId,
            transformedRows,
            skipErrorRows,
            importErrors,
            credentials
          ))
          break
        case 'appointments':
          ;({ successCount, errorCount } = await importAppointments(
            hospitalId,
            transformedRows,
            skipErrorRows,
            importErrors
          ))
          break
        case 'treatments':
          ;({ successCount, errorCount } = await importTreatments(
            hospitalId,
            transformedRows,
            skipErrorRows,
            importErrors
          ))
          break
        case 'invoices':
          ;({ successCount, errorCount } = await importInvoices(
            hospitalId,
            transformedRows,
            skipErrorRows,
            importErrors
          ))
          break
        case 'payments':
          ;({ successCount, errorCount } = await importPayments(
            hospitalId,
            transformedRows,
            skipErrorRows,
            importErrors
          ))
          break
        case 'inventory':
          ;({ successCount, errorCount } = await importInventory(
            hospitalId,
            transformedRows,
            skipErrorRows,
            importErrors
          ))
          break
      }
    } catch (batchErr: any) {
      await prisma.dataImportJob.update({
        where: { id: jobId },
        data: {
          status: 'FAILED',
          errorLog: batchErr.message,
          successCount,
          errorCount,
        },
      })
      // Staff created before the failure still need their passwords.
      return NextResponse.json(
        {
          success: false,
          jobId,
          totalRows: parsed.totalRows,
          imported: successCount,
          skipped: errorCount,
          errors: [{ row: 0, message: batchErr.message }],
          ...(credentials.length > 0 && { credentials }),
        },
        { headers: { 'Cache-Control': 'no-store' } }
      )
    }

    // Update job as completed
    await prisma.dataImportJob.update({
      where: { id: jobId },
      data: {
        status: errorCount > 0 && successCount === 0 ? 'FAILED' : 'COMPLETED',
        completedAt: new Date(),
        successCount,
        errorCount,
        errorLog: importErrors.length > 0 ? JSON.stringify(importErrors) : null,
      },
    })

    // Audit log
    await prisma.auditLog.create({
      data: {
        hospitalId,
        userId: session!.user.id,
        action: 'DATA_IMPORT',
        entityType: job.entityType,
        entityId: jobId,
        newValues: JSON.stringify({
          fileName: job.fileName,
          entityType: job.entityType,
          totalRows: parsed.totalRows,
          imported: successCount,
          skipped: errorCount,
        }),
      },
    })

    return NextResponse.json(
      {
        success: true,
        jobId,
        totalRows: parsed.totalRows,
        imported: successCount,
        skipped: errorCount,
        errors: importErrors.slice(0, 50),
        ...(credentials.length > 0 && { credentials }),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (err: any) {
    logger.error({ err }, 'Data import commit error:')
    return NextResponse.json(
      { error: await translateError(err.message || 'Import failed') },
      { status: 500 }
    )
  }
}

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

function importPatients(
  hospitalId: string,
  rows: ImportRow[],
  skipErrors: boolean,
  errors: RowError[]
) {
  return writeRows({
    hospitalId,
    model: 'patient',
    number: { field: 'patientId', prefix: 'PAT' },
    rows,
    skipErrors,
    errors,
    prepare: (row) => {
      // Handle name splitting: if firstName contains space and no lastName, split it
      let firstName = row.firstName || ''
      let lastName = row.lastName || ''
      if (firstName && !lastName && firstName.includes(' ')) {
        const parts = firstName.split(' ')
        firstName = parts[0]
        lastName = parts.slice(1).join(' ')
      }

      if (!firstName || !row.phone) {
        throw new RowProblem(
          'Missing required: firstName or phone',
          `Row ${row._rowNum}: Missing firstName or phone`
        )
      }

      return {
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
      }
    },
  })
}

interface StaffCredential {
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

  // Each password takes the processor tens of milliseconds to hash. Four at once
  // is as many as Node works on, and leaves no one signing in waiting long.
  const passwords: { plain: string; hash: string }[] = []
  const newPasswords = () =>
    Promise.all(
      Array.from({ length: 4 }, async () => {
        // 72 random bits, URL-safe so it survives copy and paste.
        const plain = randomBytes(9).toString('base64url')
        return { plain, hash: await hashPassword(plain) }
      })
    )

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
      if (passwords.length === 0) passwords.push(...(await newPasswords()))
      const { plain: tempPassword, hash: hashedPassword } = passwords.pop()!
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

/** Finds a record from what the file calls it. */
type Lookup = (reference: any) => string | undefined

function lookup(map: Map<string, string>): Lookup {
  return (reference) => map.get(reference) || map.get(reference?.toLowerCase?.())
}

async function patientLookup(hospitalId: string): Promise<Lookup> {
  const patients = await prisma.patient.findMany({
    where: { hospitalId },
    select: { id: true, patientId: true, phone: true, firstName: true, lastName: true },
  })
  const map = new Map<string, string>()
  patients.forEach((p) => {
    map.set(p.patientId, p.id)
    map.set(p.phone, p.id)
    map.set(`${p.firstName} ${p.lastName}`.toLowerCase(), p.id)
  })
  return lookup(map)
}

async function staffLookup(hospitalId: string): Promise<Lookup> {
  const staff = await prisma.staff.findMany({
    where: { hospitalId },
    select: { id: true, employeeId: true, firstName: true, lastName: true },
  })
  const map = new Map<string, string>()
  staff.forEach((s) => {
    map.set(s.employeeId, s.id)
    map.set(`${s.firstName} ${s.lastName}`.toLowerCase(), s.id)
    map.set(s.firstName.toLowerCase(), s.id)
  })
  return lookup(map)
}

async function importAppointments(
  hospitalId: string,
  rows: ImportRow[],
  skipErrors: boolean,
  errors: RowError[]
) {
  const findPatient = await patientLookup(hospitalId)
  const findStaff = await staffLookup(hospitalId)

  return writeRows({
    hospitalId,
    model: 'appointment',
    number: { field: 'appointmentNo', prefix: 'APT' },
    rows,
    skipErrors,
    errors,
    prepare: (row) => {
      const patientId = findPatient(row.patientRef)
      if (!patientId) {
        throw new RowProblem(
          `Patient "${row.patientRef}" not found`,
          `Row ${row._rowNum}: Patient "${row.patientRef}" not found`
        )
      }
      const doctorId = findStaff(row.doctorRef)
      if (!doctorId) {
        throw new RowProblem(
          `Doctor "${row.doctorRef}" not found`,
          `Row ${row._rowNum}: Doctor "${row.doctorRef}" not found`
        )
      }
      if (!row.scheduledDate || !row.scheduledTime) {
        throw new RowProblem(
          'Missing scheduledDate or scheduledTime',
          `Row ${row._rowNum}: Missing scheduledDate or scheduledTime`
        )
      }

      return {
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
      }
    },
  })
}

async function importTreatments(
  hospitalId: string,
  rows: ImportRow[],
  skipErrors: boolean,
  errors: RowError[]
) {
  const findPatient = await patientLookup(hospitalId)
  const findStaff = await staffLookup(hospitalId)

  const procedures = await prisma.procedure.findMany({
    where: { hospitalId },
    select: { id: true, name: true, code: true },
  })
  const procedureIds = new Map<string, string>()
  procedures.forEach((p) => {
    procedureIds.set(p.name.toLowerCase(), p.id)
    if (p.code) procedureIds.set(p.code.toLowerCase(), p.id)
  })

  return writeRows({
    hospitalId,
    model: 'treatment',
    number: { field: 'treatmentNo', prefix: 'TRT' },
    rows,
    skipErrors,
    errors,
    prepare: (row) => {
      const patientId = findPatient(row.patientRef)
      if (!patientId) {
        throw new RowProblem(
          `Patient "${row.patientRef}" not found`,
          `Row ${row._rowNum}: Patient not found`
        )
      }
      const doctorId = findStaff(row.doctorRef)
      if (!doctorId) {
        throw new RowProblem(
          `Doctor "${row.doctorRef}" not found`,
          `Row ${row._rowNum}: Doctor not found`
        )
      }
      const procedureId = procedureIds.get(row.procedureRef?.toLowerCase?.())
      if (!procedureId) {
        throw new RowProblem(
          `Procedure "${row.procedureRef}" not found`,
          `Row ${row._rowNum}: Procedure not found`
        )
      }
      if (row.cost === null || row.cost === undefined) {
        throw new RowProblem('Cost is required', `Row ${row._rowNum}: Cost is required`)
      }

      return {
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
      }
    },
  })
}

async function importInvoices(
  hospitalId: string,
  rows: ImportRow[],
  skipErrors: boolean,
  errors: RowError[]
) {
  const findPatient = await patientLookup(hospitalId)

  return writeRows({
    hospitalId,
    model: 'invoice',
    number: { field: 'invoiceNo', prefix: 'INV' },
    rows,
    skipErrors,
    errors,
    prepare: (row) => {
      const patientId = findPatient(row.patientRef)
      if (!patientId) {
        throw new RowProblem(
          `Patient "${row.patientRef}" not found`,
          `Row ${row._rowNum}: Patient not found`
        )
      }

      const subtotal = row.subtotal ?? 0
      const totalAmount = row.totalAmount ?? subtotal
      const paidAmount = row.paidAmount ?? 0
      const cgstAmount = row.cgstAmount ?? 0
      const sgstAmount = row.sgstAmount ?? 0

      return {
        patientId,
        subtotal,
        totalAmount,
        paidAmount,
        balanceAmount: row.balanceAmount ?? totalAmount - paidAmount,
        taxableAmount: row.taxableAmount ?? subtotal,
        cgstAmount,
        sgstAmount,
        // Scalar tax total for the country-agnostic model; imported rows are
        // historical GST, so derive it from the legacy columns.
        taxAmount: Math.round((Number(cgstAmount) + Number(sgstAmount)) * 100) / 100,
        discountAmount: row.discountAmount || 0,
        status:
          row.status ||
          (paidAmount >= totalAmount ? 'PAID' : paidAmount > 0 ? 'PARTIALLY_PAID' : 'PENDING'),
        dueDate: row.dueDate || undefined,
        notes: row.notes || undefined,
      }
    },
  })
}

async function importPayments(
  hospitalId: string,
  rows: ImportRow[],
  skipErrors: boolean,
  errors: RowError[]
) {
  const invoices = await prisma.invoice.findMany({
    where: { hospitalId },
    select: { id: true, invoiceNo: true },
  })
  const map = new Map<string, string>()
  invoices.forEach((inv) => {
    map.set(inv.invoiceNo, inv.id)
    map.set(inv.invoiceNo.toLowerCase(), inv.id)
  })
  const findInvoice = lookup(map)

  return writeRows({
    hospitalId,
    model: 'payment',
    // The clinic's one series, shared with every other way of recording a payment
    number: { field: 'paymentNo', series: new PaymentNumbers(prisma, hospitalId) },
    rows,
    skipErrors,
    errors,
    prepare: (row) => {
      const invoiceId = findInvoice(row.invoiceRef)
      if (!invoiceId) {
        throw new RowProblem(
          `Invoice "${row.invoiceRef}" not found`,
          `Row ${row._rowNum}: Invoice not found`
        )
      }
      if (!row.amount || !row.paymentMethod) {
        throw new RowProblem(
          'Amount and paymentMethod are required',
          `Row ${row._rowNum}: Amount and paymentMethod are required`
        )
      }

      return {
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
      }
    },
  })
}

async function importInventory(
  hospitalId: string,
  rows: ImportRow[],
  skipErrors: boolean,
  errors: RowError[]
) {
  const items = await prisma.inventoryItem.findMany({
    where: { hospitalId },
    select: { sku: true },
  })
  // SKUs in use, including those earlier in the file. Upper and lower case are
  // the same SKU to the database.
  const skus = new Set(items.map((item) => item.sku.toLowerCase()))

  return writeRows({
    hospitalId,
    model: 'inventoryItem',
    number: { field: 'sku', prefix: 'SKU' },
    rows,
    skipErrors,
    errors,
    prepare: (row) => {
      if (!row.name || !row.unit || row.purchasePrice === null || row.purchasePrice === undefined) {
        throw new RowProblem(
          'name, unit, and purchasePrice are required',
          `Row ${row._rowNum}: name, unit, and purchasePrice are required`
        )
      }
      if (row.sku) {
        const sku = String(row.sku).toLowerCase()
        if (skus.has(sku)) {
          throw new RowProblem(
            `SKU "${row.sku}" already exists`,
            `Row ${row._rowNum}: SKU "${row.sku}" already exists`
          )
        }
        skus.add(sku)
      }

      return {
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
      }
    },
  })
}
