import { test, expect } from './fixtures/auth'

// How much the browser has to download and run for the everyday screens. Size
// doesn't vary between machines as time does, and creeps up unnoticed: every
// page once carried the app's 290 KB of texts in its HTML.
//
// Over a limit? Find what was added (`npx next experimental-analyze`) and load it
// when it's needed (next/dynamic). Raise the limit only for something every user
// of the page needs at once. See docs/PERFORMANCE.md.
const LIMITS = [
  // Uncompressed, in KB.
  { page: '/dashboard', html: 60, scripts: 2000 },
  { page: '/patients', html: 60, scripts: 1600 },
  { page: '/appointments/new', html: 60, scripts: 1600 },
]

// The development server sends unminified code.
test.skip(!process.env.CI, 'needs the production build')

for (const limit of LIMITS) {
  test(`${limit.page} stays light`, async ({ adminPage: page }) => {
    await page.goto(limit.page, { waitUntil: 'networkidle' })
    const [html, script] = await page.evaluate(() => {
      const [document] = performance.getEntriesByType('navigation') as PerformanceResourceTiming[]
      const scripts = (
        performance.getEntriesByType('resource') as PerformanceResourceTiming[]
      ).filter((file) => new URL(file.name).pathname.endsWith('.js'))
      // As unpacked, whether or not the browser had them already.
      return [
        document.decodedBodySize,
        scripts.reduce((sum, file) => sum + file.decodedBodySize, 0),
      ]
    })

    expect(script, 'scripts were counted').toBeGreaterThan(100_000)
    expect(Math.round(html / 1000), 'KB of HTML').toBeLessThanOrEqual(limit.html)
    expect(Math.round(script / 1000), 'KB of scripts').toBeLessThanOrEqual(limit.scripts)
  })
}
