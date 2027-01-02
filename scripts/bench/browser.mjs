/**
 * Times the app's screens in a real browser on a slow computer.
 *
 *   node scripts/bench/browser.mjs http://localhost:3330
 *   node scripts/bench/browser.mjs http://localhost:3331 http://localhost:3330
 *
 * The processor is slowed down (4 times by default) and the connection is an
 * ordinary one (20 Mbit/s, 20 ms), because on a developer's machine every page
 * is fast. Per screen it prints, for a first visit (nothing cached) and a later
 * one: when something useful is on screen, when its data is there, how long the
 * page was too busy to react, when it asked for its data and how long the answer
 * took, and how much was downloaded.
 *
 * Options: --runs=5  --cpu=4  --only=<text>  --json=<file>
 * BENCH_BROWSER_CHANNEL=msedge (or chrome) uses an installed browser.
 * It expects the clinic from scripts/bench/seed-clinic.ts. See docs/PERFORMANCE.md.
 */
import { writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const arg = args.find((a) => a.startsWith(`--${name}=`))
  return arg ? arg.slice(name.length + 3) : fallback
}
const bases = args.filter((a) => !a.startsWith('--')).map((a) => a.replace(/\/$/, ''))
if (bases.length < 1 || bases.length > 2) {
  console.error('Usage: node scripts/bench/browser.mjs <address> [<address to compare>] [options]')
  process.exit(1)
}
const runs = Number(option('runs', '5'))
const cpu = Number(option('cpu', '4'))
const only = option('only', '').toLowerCase()
const email = process.env.BENCH_EMAIL || 'admin0@bench-clinic.example'
const password = process.env.BENCH_PASSWORD || 'Bench-Clinic-1'

// [screen, address, the request whose answer it waits for]
const screens = [
  ['Sign-in page', '/login', null],
  ['Dashboard', '/dashboard', '/api/dashboard/stats'],
  ['Patients', '/patients', '/api/patients'],
  ['Appointments', '/appointments', '/api/appointments'],
  ["Today's queue", '/appointments/queue', '/api/appointments/today'],
  ['New appointment', '/appointments/new', '/api/staff/doctors'],
  ['Invoices', '/billing/invoices', '/api/invoices'],
  ['Billing', '/billing', '/api/billing/reports'],
  ['New invoice', '/billing/invoices/new', null],
  ['Treatments', '/treatments', '/api/treatments'],
  ['Reports', '/reports', '/api/reports/analytics'],
  ['Patient record', '/patients/<id>', '/api/patients/'],
].filter(([name]) => name.toLowerCase().includes(only))

const browser = await chromium.launch({ channel: process.env.BENCH_BROWSER_CHANNEL || undefined })
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
const range = (list) => `${Math.round(Math.min(...list))}–${Math.round(Math.max(...list))}`

let visitor = Math.floor(Math.random() * 200)
async function signedIn(base) {
  const context = await browser.newContext({ locale: 'en-IN' })
  const res = await context.request.post(`${base}/api/auth/sign-in/email`, {
    data: { email, password },
    headers: { origin: base, 'x-forwarded-for': `198.51.100.${(visitor++ % 250) + 1}` },
  })
  if (!res.ok()) throw new Error(`Sign-in at ${base} answered ${res.status()}`)
  return context
}

async function visit(context, base, path, api) {
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 20,
    downloadThroughput: (20 * 1e6) / 8,
    uploadThroughput: (10 * 1e6) / 8,
  })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu })
  const kinds = new Map()
  const sent = { Document: 0, Script: 0, Stylesheet: 0, Fetch: 0, other: 0 }
  cdp.on('Network.responseReceived', (e) => kinds.set(e.requestId, e.type))
  cdp.on('Network.loadingFinished', (e) => {
    const kind = kinds.get(e.requestId)
    sent[kind in sent ? kind : 'other'] += e.encodedDataLength
  })
  await page.addInitScript(() => {
    const bench = (window.__bench = { busy: 0, ready: 0 })
    // When the last placeholder left the page: then its data is on screen.
    new MutationObserver(() => {
      if (!document.querySelector('main')) return
      const waiting = document.querySelector('main .animate-pulse, main .animate-spin')
      if (waiting) bench.ready = 0
      else if (!bench.ready) bench.ready = performance.now()
    }).observe(document, { childList: true, subtree: true })
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) bench.busy += Math.max(0, entry.duration - 50)
    }).observe({ type: 'longtask', buffered: true })
  })
  const answered = api
    ? page.waitForResponse((r) => new URL(r.url()).pathname.startsWith(api), { timeout: 60000 })
    : null
  await page.goto(base + path, { waitUntil: 'load' })
  if (answered) await (await answered).finished()
  // Until the placeholders are gone and the page has settled.
  await page.waitForFunction(
    () => !document.querySelector('main .animate-pulse, main .animate-spin'),
    null,
    { timeout: 60000 }
  )
  await page.waitForLoadState('networkidle')
  const result = await page.evaluate((api) => {
    const shown = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0
    // The request for its data: when it was sent, and how long the answer took.
    const data = api
      ? performance
          .getEntriesByType('resource')
          .find((entry) => new URL(entry.name).pathname.startsWith(api))
      : undefined
    const asked = data?.startTime ?? 0
    const answered = data?.responseEnd ?? 0
    return {
      fcp: shown,
      // A page without placeholders is ready when it is shown, or has its data.
      ready: Math.max(shown, answered, window.__bench.ready),
      busy: window.__bench.busy,
      asked,
      answer: answered - asked,
    }
  }, api)
  await page.close()
  return { ...result, sent }
}

const report = []
const kb = (n) => `${Math.round(n / 1000)} KB`
for (const [name, path, api] of screens) {
  const row = { name, results: bases.map(() => ({ first: [], later: [] })) }
  for (let i = 0; i < runs; i++) {
    for (const b of i % 2 ? [...bases.keys()].reverse() : bases.keys()) {
      const base = bases[b]
      const context =
        path === '/login' ? await browser.newContext({ locale: 'en-IN' }) : await signedIn(base)
      let address = path
      if (path.includes('<id>')) {
        const list = await (
          await context.request.get(`${base}/api/patients?limit=1&page=40`)
        ).json()
        address = path.replace('<id>', list.patients[0].id)
      }
      row.results[b].first.push(await visit(context, base, address, api))
      row.results[b].later.push(await visit(context, base, address, api))
      await context.close()
    }
  }
  report.push(row)
  for (const when of ['first', 'later']) {
    const cells = row.results.map((r) => {
      const of = (key) => r[when].map((v) => v[key])
      const sent = r[when].at(-1).sent
      return (
        `shown ${Math.round(median(of('fcp')))} ms, ready ${Math.round(median(of('ready')))} ms ` +
        `(${range(of('ready'))}), busy ${Math.round(median(of('busy')))} ms, ` +
        `data asked at ${Math.round(median(of('asked')))} ms, took ${Math.round(median(of('answer')))} ms, ` +
        `html ${kb(sent.Document)} js ${kb(sent.Script)} css ${kb(sent.Stylesheet)} data ${kb(sent.Fetch)}`
      )
    })
    console.log(`${name.padEnd(16)} ${when}: ${cells.join('\n                    →   ')}`)
  }
}
const file = option('json', '')
if (file) writeFileSync(file, JSON.stringify({ bases, runs, cpu, report }, null, 2))
await browser.close()
