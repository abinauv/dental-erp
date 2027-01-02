/**
 * Times a data import end to end: upload, check, import.
 *
 *   node scripts/bench/import.mjs http://localhost:3330 --rows=5000 [--type=staff]
 *   node scripts/bench/import.mjs http://localhost:3330 --file=patients.xlsx
 *
 * It ADDS invented patients (or staff) to the clinic of BENCH_EMAIL, so use it on
 * a local test database only. Next to the time of each step it prints how long
 * the server kept everyone else waiting. See docs/PERFORMANCE.md.
 */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const args = process.argv.slice(2)
const option = (name, fallback) =>
  args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const base = args.find((a) => !a.startsWith('--'))?.replace(/\/$/, '')
if (!base || !['localhost', '127.0.0.1'].includes(new URL(base).hostname)) {
  console.error('Usage: node scripts/bench/import.mjs http://localhost:<port> [--rows=5000]')
  process.exit(1)
}
const count = Number(option('rows', '5000'))
const type = option('type', 'patients')
const email = process.env.BENCH_EMAIL || 'admin0@bench-clinic.example'
const password = process.env.BENCH_PASSWORD || 'Bench-Clinic-1'

const signIn = await fetch(`${base}/api/auth/sign-in/email`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: base },
  body: JSON.stringify({ email, password }),
})
if (!signIn.ok) throw new Error(`Sign-in answered ${signIn.status}`)
const cookie = signIn.headers
  .getSetCookie()
  .map((c) => c.split(';')[0])
  .join('; ')

// Phone numbers and emails nobody in the database has yet.
const batch = String(Date.now()).slice(-5)
const phone = (i) => `8${batch[0]}${batch.slice(1)}${String(i).padStart(4, '0')}`
const rows =
  type === 'staff'
    ? [
        'First Name,Last Name,Email,Phone,Role',
        ...Array.from(
          { length: count },
          (_, i) => `Staff${i},Invented,s${batch}x${i}@example.com,${phone(i)},Receptionist`
        ),
      ]
    : [
        'First Name,Last Name,Date of Birth,Gender,Phone,Email,Address,City',
        ...Array.from(
          { length: count },
          (_, i) =>
            `Patient${i},Invented,${1950 + (i % 60)}-0${1 + (i % 9)}-1${i % 9},${i % 2 ? 'Male' : 'Female'},` +
            `${phone(i)},p${batch}x${i}@example.com,"${i}, Invented Nagar",Chennai`
        ),
      ]
const file = option('file', '')
const content = file ? readFileSync(file) : rows.join('\n')
const name = file ? basename(file) : `${type}.csv`

const FIELDS = {
  'First Name': 'firstName',
  'Last Name': 'lastName',
  'Date of Birth': 'dateOfBirth',
  Gender: 'gender',
  Phone: 'phone',
  Email: 'email',
  Address: 'address',
  City: 'city',
  Role: 'role',
}

async function step(label, path, body, headers = {}) {
  let running = true
  let worst = 0
  const probe = (async () => {
    while (running) {
      const started = performance.now()
      await (await fetch(`${base}/api/health`)).text()
      worst = Math.max(worst, performance.now() - started)
      await new Promise((resolve) => setTimeout(resolve, 2))
    }
  })()
  const started = performance.now()
  const res = await fetch(base + path, { method: 'POST', headers: { cookie, ...headers }, body })
  const answer = await res.json()
  const took = performance.now() - started
  running = false
  await probe
  console.log(
    `${label.padEnd(8)} ${Math.round(took)} ms, others waited up to ${Math.round(worst)} ms`
  )
  if (!res.ok || answer.success === false) {
    throw new Error(`${label}: HTTP ${res.status} ${JSON.stringify(answer).slice(0, 300)}`)
  }
  return answer
}

const form = new FormData()
form.set('file', new Blob([content]), name)
form.set('entityType', type)
const { jobId, columns, totalRows } = await step('upload', '/api/data-import/upload', form)
const mapping = Object.fromEntries(columns.filter((c) => FIELDS[c]).map((c) => [c, FIELDS[c]]))
const json = { 'content-type': 'application/json' }
await step('check', '/api/data-import/validate', JSON.stringify({ jobId, mapping }), json)
const done = await step(
  'import',
  '/api/data-import/commit',
  JSON.stringify({ jobId, mapping, skipErrorRows: true }),
  json
)
console.log(`${done.imported} of ${totalRows} rows imported, ${done.skipped} skipped`)
