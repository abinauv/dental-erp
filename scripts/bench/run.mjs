/**
 * Times the app's busiest requests against a running server.
 *
 *   node scripts/bench/run.mjs http://localhost:3330
 *   node scripts/bench/run.mjs http://localhost:3331 http://localhost:3330
 *
 * With two addresses (old, then new) it alternates between them, request by
 * request, so whatever else the machine is doing hits both alike. It prints the
 * median and the spread (10th–90th percentile), the size sent over the network,
 * and how long the slow operations kept everyone else waiting.
 *
 * Options: --runs=20  --only=<text>  --json=<file>  --clients=10 (several users
 * at once instead of one)  --seconds=20
 *
 * It expects the clinic from scripts/bench/seed-clinic.ts. BENCH_EMAIL and
 * BENCH_PASSWORD name another account. See docs/PERFORMANCE.md.
 */
import http from 'node:http'
import https from 'node:https'
import { writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const arg = args.find((a) => a.startsWith(`--${name}=`))
  return arg ? arg.slice(name.length + 3) : fallback
}
const bases = args.filter((a) => !a.startsWith('--')).map((a) => a.replace(/\/$/, ''))
if (bases.length < 1 || bases.length > 2) {
  console.error('Usage: node scripts/bench/run.mjs <address> [<address to compare>] [options]')
  process.exit(1)
}
const runs = Number(option('runs', '20'))
const only = option('only', '')
const email = process.env.BENCH_EMAIL || 'admin0@bench-clinic.example'
const password = process.env.BENCH_PASSWORD || 'Bench-Clinic-1'

const agents = {
  'http:': new http.Agent({ keepAlive: true, maxSockets: 64 }),
  'https:': new https.Agent({ keepAlive: true, maxSockets: 64 }),
}

/** One request: status, milliseconds to the last byte, bytes on the wire, body. */
function request(base, path, { method = 'GET', headers = {}, body } = {}) {
  const url = new URL(path, base)
  const started = performance.now()
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(
      url,
      { method, agent: agents[url.protocol], headers: { 'accept-encoding': 'gzip', ...headers } },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('error', reject)
        res.on('end', () => {
          const raw = Buffer.concat(chunks)
          const ms = performance.now() - started
          const text = () =>
            (res.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString()
          resolve({ status: res.statusCode, headers: res.headers, ms, bytes: raw.length, text })
        })
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

// Each sign-in comes from "its own" address, or the sign-in limit stops the run.
let visitor = Math.floor(Math.random() * 25000)
const signIn = (base) =>
  request(base, '/api/auth/sign-in/email', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: base,
      'x-forwarded-for': `198.51.${100 + (Math.floor(visitor / 250) % 100)}.${(visitor++ % 250) + 1}`,
    },
    body: JSON.stringify({ email, password }),
  })

async function session(base) {
  const res = await signIn(base)
  if (res.status !== 200) throw new Error(`Sign-in at ${base} answered ${res.status}`)
  return res.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ')
}

const day = (offset = 0) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10)
const fromDay = (n) => `dateFrom=${day(-n)}&dateTo=${day()}`

/** What to measure, most frequent first. `ids` are records of the seeded clinic. */
const scenarios = (ids) => [
  // Many times an hour, for everyone.
  ['Dashboard page (HTML)', '/dashboard'],
  ['Dashboard figures', '/api/dashboard/stats'],
  ['Notification check', '/api/notifications?limit=20'],
  ["Today's queue", '/api/appointments/today'],
  ['Patient list', '/api/patients?page=1&limit=10'],
  ['Patient search: name', '/api/patients?search=Revathi&limit=10'],
  ['Patient search: full name', '/api/patients?search=Revathi+Dhana&limit=10'],
  ['Patient search: phone', '/api/patients?search=90000012&limit=10'],
  ['Top search bar: name', '/api/search?q=Revathi'],
  ['Top search bar: patient no.', `/api/search?q=${ids.patientNo}`],
  ['Patient record', `/api/patients/${ids.patient}`],
  ['Patient history', `/api/patients/${ids.patient}/timeline`],
  ['Appointment list', '/api/appointments?page=1&limit=10'],
  ['Appointments: day view', `/api/appointments?view=day&date=${day()}`],
  ['Appointments: week view', `/api/appointments?view=week&date=${day()}`],
  ['Appointments: month view', `/api/appointments?view=month&date=${day(-35)}`],
  ['Appointment search', '/api/appointments?search=Revathi&limit=10'],
  ['Free slots', `/api/appointments/slots?doctorId=${ids.doctor}&date=${day(1)}`],
  ['Invoice list', '/api/invoices?page=1&limit=10'],
  ['Invoice search', '/api/invoices?search=Revathi&limit=10'],
  ['Payment list', '/api/payments?page=1&limit=10'],
  ['Treatment list', '/api/treatments?page=1&limit=10'],
  ['Prescription list', '/api/prescriptions?page=1&limit=10'],
  // A few times a day.
  ['Billing: outstanding', '/api/billing/reports?type=outstanding&details=false'],
  ['Billing: summary', '/api/billing/reports?type=summary&preset=this_month'],
  ['Billing: payments, 1 year', `/api/billing/reports?type=payments&${fromDay(365)}`],
  [
    'Billing: by day, 1 year',
    `/api/billing/reports?type=daily_collection&details=false&${fromDay(365)}`,
  ],
  ['Billing: revenue, 1 year', `/api/billing/reports?type=revenue&${fromDay(365)}`],
  ['Billing: by procedure, 1 year', `/api/billing/reports?type=procedure_revenue&${fromDay(365)}`],
  ['Billing: by doctor, 1 year', `/api/billing/reports?type=doctor_revenue&${fromDay(365)}`],
  ['Reports: patients, 1 year', `/api/reports/analytics?type=patient&${fromDay(365)}`],
  ['Reports: clinical, 1 year', `/api/reports/analytics?type=clinical&${fromDay(365)}`],
  ['Reports: financial, 1 year', `/api/reports/analytics?type=financial&${fromDay(365)}`],
  ['Reports: operational, 1 year', `/api/reports/analytics?type=operational&${fromDay(365)}`],
  ['Report as Excel, 1 year', `/api/reports/export?type=financial&format=excel&${fromDay(365)}`],
  ['CRM dashboard', '/api/crm/dashboard'],
  ['CRM segments', '/api/crm/segments'],
  ['Message statistics', '/api/communications/analytics?period=30'],
  ['Inventory reports', '/api/inventory/reports'],
  ['Audit log', '/api/audit-log?limit=50'],
  ['Audit log search', '/api/audit-log?limit=50&q=APT2026'],
]

const sorted = (list) => [...list].sort((a, b) => a - b)
const at = (list, q) => sorted(list)[Math.min(list.length - 1, Math.floor(list.length * q))]
const ms = (n) => (n >= 100 ? n.toFixed(0) : n.toFixed(1))
const size = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e3).toFixed(1)} KB`)

/**
 * The longest a trivial request (/api/health) waits while `work` runs: how long
 * the operation stops the server from answering anyone else.
 */
async function stall(base, work) {
  let running = true
  let worst = 0
  const probe = (async () => {
    while (running) {
      worst = Math.max(worst, (await request(base, '/api/health')).ms)
      await new Promise((resolve) => setTimeout(resolve, 2))
    }
  })()
  await work()
  running = false
  await probe
  return worst
}

async function findIds(base, cookie) {
  const get = async (path) =>
    JSON.parse((await request(base, path, { headers: { cookie } })).text())
  const appointments = (await get(`/api/appointments?view=day&date=${day(-1)}`)).appointments
  const { doctors } = await get('/api/staff/doctors')
  if (!appointments?.length || !doctors?.length) {
    throw new Error('No data: fill the database with scripts/bench/seed-clinic.ts first.')
  }
  return {
    patient: appointments[0].patientId,
    patientNo: appointments[0].patient.patientId,
    doctor: doctors[0].id,
  }
}

async function oneUser() {
  const cookies = await Promise.all(bases.map(session))
  const ids = await findIds(bases[0], cookies[0])
  const results = []
  const list = scenarios(ids).filter(([name]) => name.toLowerCase().includes(only.toLowerCase()))

  const measure = async (name, run) => {
    const samples = bases.map(() => ({ ms: [], stall: [], bytes: 0, status: 0 }))
    for (let i = -3; i < runs; i++) {
      // Alternate who goes first, too.
      for (const b of i % 2 ? [...bases.keys()].reverse() : bases.keys()) {
        let res
        const stalled = await stall(bases[b], async () => {
          res = await run(b)
        })
        // The first rounds warm up the code and the database's memory.
        if (i < 0) continue
        samples[b].ms.push(res.ms)
        samples[b].stall.push(stalled)
        samples[b].bytes = res.bytes
        samples[b].status = res.status
      }
    }
    const row = samples.map((s) => ({
      median: at(s.ms, 0.5),
      p10: at(s.ms, 0.1),
      p90: at(s.ms, 0.9),
      stall: at(s.stall, 0.5),
      bytes: s.bytes,
      status: s.status,
    }))
    results.push({ name, results: row })
    const cell = (r) =>
      `${ms(r.median).padStart(6)} ms (${ms(r.p10)}–${ms(r.p90)})`.padEnd(26) +
      `${size(r.bytes).padStart(9)}  stall ${ms(r.stall).padStart(5)}` +
      (r.status === 200 ? '' : `  HTTP ${r.status}`)
    const change =
      row.length === 2 ? `   ${(row[0].median / row[1].median).toFixed(1)}x faster` : ''
    console.log(`${name.padEnd(30)} ${row.map(cell).join('   →   ')}${change}`)
  }

  if ('sign-in'.includes(only.toLowerCase())) await measure('Sign-in', (b) => signIn(bases[b]))
  for (const [name, path] of list) {
    await measure(name, (b) => request(bases[b], path, { headers: { cookie: cookies[b] } }))
  }
  return results
}

/** Several people working at once, each opening one screen after another. */
async function manyUsers(clients) {
  const seconds = Number(option('seconds', '20'))
  const results = []
  for (const base of bases) {
    const cookies = await Promise.all(Array.from({ length: clients }, () => session(base)))
    const ids = await findIds(base, cookies[0])
    const list = scenarios(ids).filter(([name]) => name.toLowerCase().includes(only.toLowerCase()))
    const everyday = only ? list : list.slice(0, 23)
    for (const [, path] of everyday) await request(base, path, { headers: { cookie: cookies[0] } })
    const times = []
    let failed = 0
    const until = performance.now() + seconds * 1000
    await Promise.all(
      cookies.map(async (cookie, c) => {
        for (let i = c * 3; performance.now() < until; i++) {
          const res = await request(base, everyday[i % everyday.length][1], { headers: { cookie } })
          times.push(res.ms)
          if (res.status !== 200) failed++
        }
      })
    )
    const row = {
      base,
      clients,
      perSecond: times.length / seconds,
      median: at(times, 0.5),
      p95: at(times, 0.95),
      p99: at(times, 0.99),
      failed,
    }
    results.push(row)
    console.log(
      `${base}  ${clients} at once: ${row.perSecond.toFixed(1)} requests/s, median ${ms(row.median)} ms, ` +
        `95% under ${ms(row.p95)} ms, 99% under ${ms(row.p99)} ms, ${failed} failed`
    )
  }
  return results
}

const clients = Number(option('clients', '0'))
const results = clients > 0 ? await manyUsers(clients) : await oneUser()
const file = option('json', '')
if (file) writeFileSync(file, JSON.stringify({ bases, runs, results }, null, 2))
for (const agent of Object.values(agents)) agent.destroy()
