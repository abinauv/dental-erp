/**
 * Fills a LOCAL database with one large invented clinic, for measuring speed.
 *
 *   DATABASE_URL=mysql://… npx tsx scripts/bench/seed-clinic.ts
 *
 * By default: 20,000 patients, 100,000 appointments, 80,000 treatments, 60,000
 * invoices with items and payments, 250,000 audit log entries, four years of
 * history. BENCH_SCALE=0.1 makes a tenth of that. Every name is invented, and
 * the same scale always gives the same clinic (only the dates move with today).
 *
 * It adds a clinic of its own (slug "bench-clinic") and touches no other, and
 * it refuses a database that isn't on this machine, because it also adds
 * sign-ins whose password is written below. See docs/PERFORMANCE.md.
 */
import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import { PrismaClient, type Prisma } from '../../lib/generated/prisma/client'
import { mariadbPoolConfig } from '../../lib/database-url'
import { syncCredentialAccount } from '../../lib/auth-credentials'
import { hashPassword } from '../../lib/password-hash'

const BENCH_PASSWORD = 'Bench-Clinic-1'
const SLUG = 'bench-clinic'
const DAY = 24 * 60 * 60 * 1000

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set')
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('Refusing: DATABASE_URL is not a database on this machine.')
}

// Without the app's audit log hook: the log entries are made up below.
const config = mariadbPoolConfig(url)
const prisma = new PrismaClient({
  adapter: new PrismaMariaDb(config, { database: config.database }),
})

const scale = Number(process.env.BENCH_SCALE || '1')
const count = (n: number) => Math.max(1, Math.round(n * scale))

// Repeatable randomness (mulberry32).
let state = 20270101
function random(): number {
  state = (state + 0x6d2b79f5) | 0
  let t = Math.imul(state ^ (state >>> 15), 1 | state)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1))
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]
/** pick, with the earlier entries likelier. */
const weighted = <T>(list: readonly (readonly [T, number])[]): T => {
  let r = random() * list.reduce((sum, [, w]) => sum + w, 0)
  for (const [value, weight] of list) if ((r -= weight) < 0) return value
  return list[0][0]
}

// Shaped like the cuids the app makes, so the rows lie on disk as real ones do:
// by time of creation.
let sequence = 0
function id(at: Date): string {
  const tail = Math.floor(random() * 36 ** 8)
  return (
    'c' +
    at.getTime().toString(36).padStart(8, '0') +
    (sequence++ % 36 ** 4).toString(36).padStart(4, '0') +
    tail.toString(36).padStart(12, '0')
  ).slice(0, 25)
}

const FIRST_NAMES = (
  'Aarini Bhavesh Chandrika Devnath Eshani Farhan Gitali Harshad Ishwari Jayesh Kavin Lavanika ' +
  'Madhavi Nirupam Ojaswini Pranesh Quasar Revathi Samyukta Tarunika Ujwal Vaidehi Wamika Yashasvi ' +
  'Zubeda Annika Bjarne Carlotta Dietlinde Enno Frauke Gerrit Heidrun Ilka Jörn Käthe Lüder ' +
  'आरती भूषण चंद्रिका दीपांकर'
).split(' ')
const LAST_NAMES = (
  'Aravindar Bhaskaruni Chettimani Dhanapal Elangovar Fernandesh Gopalam Hariharapur Iyengarum ' +
  'Jagannathar Kalyanraman Loganayak Muthukrishnar Natarajar Oorvasi Palaniappar Ramachandrar ' +
  'Subramaniar Thirunavuk Umapathar Venkatesar Weerasekar Yogeshwar Zachariahs Großhändler ' +
  'Müllerson Schönfelder Weißberger कुलकर्णीकर देशमुखे'
).split(' ')
const CITIES = ['Chennai', 'Madurai', 'Coimbatore', 'Trichy', 'Salem', 'Erode']
const COMPLAINTS = [
  'Pain in the lower left back tooth when drinking something cold',
  'Routine check-up and cleaning',
  'Filling came loose, sharp edge',
  'Bleeding gums while brushing',
  'दाँत में दर्द, रात में ज़्यादा',
]
const PROCEDURES = [
  ['Consultation', 'DIAGNOSTIC', 300],
  ['Scaling and polishing', 'PREVENTIVE', 1200],
  ['Composite filling', 'RESTORATIVE', 1500],
  ['Root canal treatment', 'ENDODONTIC', 6500],
  ['Zirconia crown', 'PROSTHODONTIC', 9000],
  ['Extraction', 'ORAL_SURGERY', 1000],
  ['Wisdom tooth removal', 'ORAL_SURGERY', 5500],
  ['Braces adjustment', 'ORTHODONTIC', 800],
  ['Whitening', 'COSMETIC', 7000],
  ['Deep cleaning', 'PERIODONTIC', 3500],
  ['Fluoride varnish', 'PREVENTIVE', 600],
  ['Emergency visit', 'EMERGENCY', 900],
] as const
const METHODS = [
  ['UPI', 45],
  ['CASH', 30],
  ['CARD', 18],
  ['BANK_TRANSFER', 4],
  ['CHEQUE', 2],
  ['INSURANCE', 1],
] as const
const TIMES = Array.from(
  { length: 22 },
  (_, i) => `${String(9 + (i >> 1)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`
).filter((time) => time < '13:00' || time >= '14:00')

const pad = (n: number, width: number) => String(n).padStart(width, '0')
const ymd = (d: Date) => d.toISOString().slice(0, 10).replaceAll('-', '')
const plus = (d: Date, ms: number) => new Date(d.getTime() + ms)

async function insert<T>(
  label: string,
  rows: T[],
  createMany: (args: { data: T[] }) => Promise<unknown>,
  size = 1000
) {
  const started = Date.now()
  for (let i = 0; i < rows.length; i += size) {
    await createMany({ data: rows.slice(i, i + size) })
  }
  console.log(`${label.padEnd(24)} ${String(rows.length).padStart(7)}  ${Date.now() - started} ms`)
}

async function main() {
  if (await prisma.hospital.findUnique({ where: { slug: SLUG }, select: { id: true } })) {
    throw new Error(`This database already has a "${SLUG}". Start with an empty one.`)
  }

  const today = new Date(new Date().toISOString().slice(0, 10))
  const start = plus(today, -4 * 365 * DAY)
  const hospital = await prisma.hospital.create({
    data: {
      name: 'Bench Dental Clinic',
      slug: SLUG,
      email: 'info@bench-clinic.example',
      phone: '04400000000',
      onboardingCompleted: true,
      patientPortalEnabled: true,
      address: '1 Invented Street',
      city: 'Chennai',
      state: 'Tamil Nadu',
      workingHours: JSON.stringify(
        Object.fromEntries(
          ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(
            (day) => [day, { open: '09:00', close: '20:00' }]
          )
        )
      ),
    },
  })
  const hospitalId = hospital.id

  // ── Staff ────────────────────────────────────────────────────────────────
  const hash = await hashPassword(BENCH_PASSWORD)
  const roles = [
    'ADMIN',
    ...Array<'DOCTOR'>(8).fill('DOCTOR'),
    'RECEPTIONIST',
    'RECEPTIONIST',
    'ACCOUNTANT',
    'LAB_TECH',
  ] as const
  const doctors: string[] = []
  const users: string[] = []
  for (const [i, role] of roles.entries()) {
    const firstName = FIRST_NAMES[i]
    const lastName = LAST_NAMES[i]
    const email = `${role.toLowerCase().replace('_', '')}${i}@bench-clinic.example`
    const user = await prisma.user.create({
      data: {
        hospitalId,
        email,
        name: `${firstName} ${lastName}`,
        password: hash,
        role,
        isHospitalAdmin: role === 'ADMIN',
        staff: {
          create: {
            hospitalId,
            employeeId: `EMP${pad(i + 1, 3)}`,
            firstName,
            lastName,
            phone: `70000000${pad(i, 2)}`,
            email,
            specialization: role === 'DOCTOR' ? 'General Dentistry' : null,
            joiningDate: start,
          },
        },
      },
      select: { id: true, staff: { select: { id: true } } },
    })
    await syncCredentialAccount(prisma, user.id, hash)
    users.push(user.id)
    if (role === 'DOCTOR') doctors.push(user.staff!.id)
  }

  const procedures = PROCEDURES.map(([name, category, price], i) => ({
    id: id(start),
    hospitalId,
    code: `P${pad(i + 1, 3)}`,
    name,
    category,
    basePrice: price,
  }))
  await insert('procedures', procedures, (a) => prisma.procedure.createMany(a))

  // ── Patients ─────────────────────────────────────────────────────────────
  const patients: Prisma.PatientCreateManyInput[] = []
  const histories: Prisma.MedicalHistoryCreateManyInput[] = []
  const nPatients = count(20000)
  const perYear = new Map<number, number>()
  for (let i = 0; i < nPatients; i++) {
    const createdAt = plus(start, (i / nPatients) * 4 * 365 * DAY + int(9, 19) * 36e5)
    const year = createdAt.getUTCFullYear()
    const n = (perYear.get(year) ?? 0) + 1
    perYear.set(year, n)
    const patient = {
      id: id(createdAt),
      hospitalId,
      patientId: `PAT${year}${pad(n, 5)}`,
      firstName: pick(FIRST_NAMES),
      lastName: pick(LAST_NAMES),
      dateOfBirth: plus(today, -int(4, 85) * 365 * DAY),
      age: int(4, 85),
      gender: weighted([
        ['FEMALE', 50],
        ['MALE', 49],
        ['OTHER', 1],
      ] as const),
      phone: `9${pad(i, 9)}`,
      email: random() < 0.6 ? `patient${i}@bench-clinic.example` : null,
      address: `${int(1, 400)}, Invented Nagar, ${int(1, 30)}th Cross`,
      city: pick(CITIES),
      pincode: `6000${pad(int(1, 99), 2)}`,
      referredBy: random() < 0.3 ? pick(['Friend', 'Google', 'Newspaper', 'Doctor']) : null,
      isActive: random() < 0.98,
      createdAt,
      updatedAt: createdAt,
    }
    patients.push(patient)
    histories.push({
      id: id(createdAt),
      patientId: patient.id,
      hasAllergies: random() < 0.1,
      drugAllergies: random() < 0.1 ? 'Penicillin' : null,
      hasDiabetes: random() < 0.15,
      hasHypertension: random() < 0.15,
      createdAt,
      updatedAt: createdAt,
    })
  }
  await insert('patients', patients, (a) => prisma.patient.createMany(a))
  await insert('medical histories', histories, (a) => prisma.medicalHistory.createMany(a))

  // ── Appointments and treatments, oldest first ────────────────────────────
  const appointments: Prisma.AppointmentCreateManyInput[] = []
  const treatments: Prisma.TreatmentCreateManyInput[] = []
  const nAppointments = count(100000)
  const days = 4 * 365 + 30
  const perDay = nAppointments / days
  for (let day = 0, made = 0; day < days; day++) {
    const date = plus(start, day * DAY)
    const until = Math.round((day + 1) * perDay)
    for (let n = 1; made < until; made++, n++) {
      const past = date < today
      const isToday = date.getTime() === today.getTime()
      const status = past
        ? weighted([
            ['COMPLETED', 85],
            ['CANCELLED', 7],
            ['NO_SHOW', 6],
            ['RESCHEDULED', 2],
          ] as const)
        : isToday
          ? pick(['COMPLETED', 'CHECKED_IN', 'IN_PROGRESS', 'SCHEDULED', 'CONFIRMED'] as const)
          : pick(['SCHEDULED', 'CONFIRMED'] as const)
      // Someone already registered by then.
      const registered = Math.max(1, Math.floor(Math.min(1, day / (4 * 365)) * nPatients))
      const patient = patients[Math.floor(random() * registered)]
      const createdAt = plus(past || isToday ? date : today, -int(0, 10) * DAY + int(9, 19) * 36e5)
      const appointment = {
        id: id(createdAt),
        hospitalId,
        appointmentNo: `APT${ymd(date)}${pad(n, 4)}`,
        patientId: patient.id!,
        doctorId: doctors[n % doctors.length],
        scheduledDate: date,
        scheduledTime: TIMES[Math.floor(n / doctors.length) % TIMES.length],
        duration: 30,
        chairNumber: (n % 6) + 1,
        appointmentType: pick(['CONSULTATION', 'PROCEDURE', 'FOLLOW_UP', 'CHECK_UP'] as const),
        status,
        waitTime: status === 'COMPLETED' ? int(0, 45) : null,
        chiefComplaint: random() < 0.6 ? pick(COMPLAINTS) : null,
        createdAt,
        updatedAt: date,
      }
      appointments.push(appointment)
      if (status === 'COMPLETED' && random() < 0.95) {
        const procedure = pick(procedures)
        const at = plus(date, int(4, 12) * 36e5)
        treatments.push({
          id: id(at),
          hospitalId,
          treatmentNo: `TRT${ymd(date)}${pad(n, 4)}`,
          patientId: patient.id!,
          appointmentId: appointment.id,
          procedureId: procedure.id,
          doctorId: appointment.doctorId,
          toothNumbers: String(int(11, 48)),
          diagnosis: pick(COMPLAINTS),
          procedureNotes: 'Done under local anaesthesia. Patient tolerated it well.',
          status: isToday ? 'IN_PROGRESS' : 'COMPLETED',
          startTime: at,
          endTime: plus(at, int(10, 90) * 60000),
          cost: procedure.basePrice,
          createdAt: at,
          updatedAt: at,
        })
      }
    }
  }
  await insert('appointments', appointments, (a) => prisma.appointment.createMany(a))
  await insert('treatments', treatments, (a) => prisma.treatment.createMany(a))

  // ── Invoices, items and payments ─────────────────────────────────────────
  const invoices: Prisma.InvoiceCreateManyInput[] = []
  const items: Prisma.InvoiceItemCreateManyInput[] = []
  const payments: Prisma.PaymentCreateManyInput[] = []
  const nInvoices = Math.min(count(60000), treatments.length)
  const round = (n: number) => Math.round(n * 100) / 100
  for (let i = 0; i < nInvoices; i++) {
    const treatment = treatments[Math.floor((i / nInvoices) * treatments.length)]
    const createdAt = plus(new Date(treatment.createdAt as Date), 36e5)
    const invoiceId = id(createdAt)
    const lines = [
      { description: 'Treatment', quantity: 1, price: Number(treatment.cost), treatment },
      ...(random() < 0.6
        ? [{ description: 'X-ray', quantity: int(1, 3), price: 250, treatment: null }]
        : []),
    ]
    const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0)
    const discount = random() < 0.2 ? round(subtotal * 0.1) : 0
    const taxable = round(subtotal - discount)
    const half = round(taxable * 0.09)
    const total = round(taxable + half * 2)
    const old = createdAt.getTime() < today.getTime() - 30 * DAY
    const status = weighted([
      ['PAID', old ? 95 : 70],
      ['PENDING', old ? 2 : 15],
      ['PARTIALLY_PAID', old ? 1 : 10],
      ['CANCELLED', 2],
    ] as const)
    const paid = status === 'PAID' ? total : status === 'PARTIALLY_PAID' ? round(total / 2) : 0
    invoices.push({
      id: invoiceId,
      hospitalId,
      invoiceNo: `INV${ymd(createdAt)}${pad((i % 9999) + 1, 4)}`,
      patientId: treatment.patientId,
      subtotal,
      discountAmount: discount,
      taxableAmount: taxable,
      cgstAmount: half,
      sgstAmount: half,
      taxComponents: [
        { code: 'CGST', rate: 9, amount: half },
        { code: 'SGST', rate: 9, amount: half },
      ],
      taxAmount: round(half * 2),
      totalAmount: total,
      paidAmount: paid,
      balanceAmount: round(total - paid),
      status,
      dueDate: plus(createdAt, 15 * DAY),
      createdAt,
      updatedAt: createdAt,
    })
    for (const line of lines) {
      items.push({
        id: id(createdAt),
        invoiceId,
        treatmentId: line.treatment?.id ?? null,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.price,
        amount: line.price * line.quantity,
        createdAt,
      })
    }
    if (paid > 0) {
      const parts = random() < 0.1 ? [round(paid / 2), round(paid - round(paid / 2))] : [paid]
      for (const [p, amount] of parts.entries()) {
        const at = plus(createdAt, 6e5 + p * DAY)
        payments.push({
          id: id(at),
          hospitalId,
          paymentNo: `PAY${ymd(createdAt)}${pad((i % 9999) + 1, 4)}${p}`,
          invoiceId,
          amount,
          paymentMethod: weighted(METHODS),
          paymentDate: at,
          createdAt: at,
          updatedAt: at,
        })
      }
    }
  }
  await insert('invoices', invoices, (a) => prisma.invoice.createMany(a), 500)
  await insert('invoice items', items, (a) => prisma.invoiceItem.createMany(a))
  await insert('payments', payments, (a) => prisma.payment.createMany(a))

  // ── Prescriptions ────────────────────────────────────────────────────────
  const prescriptions: Prisma.PrescriptionCreateManyInput[] = []
  const medicines: Prisma.PrescriptionMedicationCreateManyInput[] = []
  for (let i = 0; i < Math.min(count(30000), treatments.length); i++) {
    const treatment = treatments[Math.floor((i / count(30000)) * treatments.length)]
    if (!treatment) break
    const createdAt = new Date(treatment.createdAt as Date)
    const prescriptionId = id(createdAt)
    prescriptions.push({
      id: prescriptionId,
      hospitalId,
      prescriptionNo: `RX${ymd(createdAt)}${pad((i % 9999) + 1, 4)}`,
      patientId: treatment.patientId,
      doctorId: treatment.doctorId,
      diagnosis: 'Post-operative pain',
      createdAt,
      updatedAt: createdAt,
    })
    for (const name of ['Amoxicillin 500mg', 'Ibuprofen 400mg'].slice(0, int(1, 2))) {
      medicines.push({
        id: id(createdAt),
        prescriptionId,
        medicationName: name,
        dosage: '1 tablet',
        frequency: '1-0-1',
        duration: '5 days',
        createdAt,
      })
    }
  }
  await insert('prescriptions', prescriptions, (a) => prisma.prescription.createMany(a))
  await insert('prescribed medicines', medicines, (a) =>
    prisma.prescriptionMedication.createMany(a)
  )

  // ── Inventory ────────────────────────────────────────────────────────────
  const stock: Prisma.InventoryItemCreateManyInput[] = Array.from({ length: 300 }, (_, i) => ({
    id: id(start),
    hospitalId,
    sku: `SKU${pad(i + 1, 4)}`,
    name: `${pick(['Gloves', 'Composite', 'Anaesthetic', 'Burs', 'Masks', 'Cement'])} ${i + 1}`,
    unit: 'pcs',
    currentStock: int(0, 200),
    purchasePrice: int(50, 4000),
    createdAt: start,
    updatedAt: start,
  }))
  await insert('inventory items', stock, (a) => prisma.inventoryItem.createMany(a))
  const moves: Prisma.StockTransactionCreateManyInput[] = []
  const nMoves = count(20000)
  for (let i = 0; i < nMoves; i++) {
    const at = plus(start, (i / nMoves) * 4 * 365 * DAY)
    const quantity = int(1, 40)
    const price = int(50, 4000)
    moves.push({
      id: id(at),
      hospitalId,
      itemId: pick(stock).id!,
      type: weighted([
        ['CONSUMPTION', 80],
        ['PURCHASE', 20],
      ] as const),
      quantity,
      previousStock: 100,
      newStock: 100,
      unitPrice: price,
      totalPrice: price * quantity,
      transactionDate: at,
      createdAt: at,
    })
  }
  await insert('stock movements', moves, (a) => prisma.stockTransaction.createMany(a))

  // ── What the app writes on its own: messages, notifications, audit log ───
  const sms: Prisma.SMSLogCreateManyInput[] = []
  const nSms = Math.min(count(50000), appointments.length)
  for (let i = 0; i < nSms; i++) {
    const appointment = appointments[Math.floor((i / nSms) * appointments.length)]
    const at = new Date(appointment.createdAt as Date)
    sms.push({
      id: id(at),
      hospitalId,
      patientId: appointment.patientId,
      phone: '9000000000',
      message: 'Reminder: your appointment at Bench Dental Clinic is tomorrow. Reply 1 to confirm.',
      status: random() < 0.95 ? 'DELIVERED' : 'FAILED',
      sentAt: at,
      createdAt: at,
      updatedAt: at,
    })
  }
  await insert('SMS log', sms, (a) => prisma.sMSLog.createMany(a))

  const notifications: Prisma.NotificationCreateManyInput[] = []
  const nNotifications = count(20000)
  for (let i = 0; i < nNotifications; i++) {
    const at = plus(start, (i / nNotifications) * 4 * 365 * DAY)
    notifications.push({
      id: id(at),
      hospitalId,
      userId: users[i % users.length],
      title: 'Appointment booked',
      message: 'A new appointment was booked.',
      type: 'APPOINTMENT',
      isRead: i < nNotifications * 0.95,
      createdAt: at,
    })
  }
  await insert('notifications', notifications, (a) => prisma.notification.createMany(a))

  const nAudit = count(250000)
  const size = 1000
  const started = Date.now()
  for (let i = 0; i < nAudit; i += size) {
    const rows: Prisma.AuditLogCreateManyInput[] = []
    for (let j = i; j < Math.min(i + size, nAudit); j++) {
      const at = plus(start, (j / nAudit) * 4 * 365 * DAY)
      const appointment = appointments[Math.floor((j / nAudit) * appointments.length)]
      const created = j % 2 === 0
      const fields = {
        appointmentNo: appointment.appointmentNo,
        patientId: appointment.patientId,
        doctorId: appointment.doctorId,
        scheduledDate: new Date(appointment.scheduledDate).toISOString(),
        scheduledTime: appointment.scheduledTime,
        duration: 30,
        appointmentType: 'CONSULTATION',
        status: 'SCHEDULED',
        priority: 'NORMAL',
        chiefComplaint: appointment.chiefComplaint ?? null,
        notes: null,
      }
      rows.push({
        id: id(at),
        hospitalId,
        userId: pick(users),
        action: created ? 'CREATE' : 'UPDATE',
        entityType: 'Appointment',
        entityId: appointment.id!,
        entityLabel: appointment.appointmentNo,
        oldValues: created ? null : JSON.stringify({ status: 'SCHEDULED' }),
        newValues: JSON.stringify(created ? fields : { status: 'COMPLETED' }),
        source: 'web',
        ipAddress: '192.0.2.10',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0',
        createdAt: at,
      })
    }
    await prisma.auditLog.createMany({ data: rows })
  }
  console.log(`${'audit log'.padEnd(24)} ${String(nAudit).padStart(7)}  ${Date.now() - started} ms`)

  // Fresh statistics, so MySQL plans its queries for the tables' real size.
  await prisma.$queryRawUnsafe(
    'ANALYZE TABLE `Patient`, `Appointment`, `Treatment`, `Invoice`, `InvoiceItem`, `Payment`, ' +
      '`Prescription`, `StockTransaction`, `SMSLog`, `Notification`, `AuditLog`'
  )
  console.log(`\nDone. Sign in as admin0@bench-clinic.example with ${BENCH_PASSWORD}`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
