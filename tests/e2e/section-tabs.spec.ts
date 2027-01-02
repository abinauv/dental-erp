import { test, expect } from './fixtures/auth'
import type { Page } from '@playwright/test'

// Pages that existed but that nothing in the app led to.
const visit = async (page: Page, section: string, tab: string, url: RegExp) => {
  await page.goto(section)
  const tabs = page.getByRole('navigation', { name: /^Pages in/ })
  await tabs.getByRole('link', { name: tab, exact: true }).click()
  await expect(page).toHaveURL(url)
  await expect(tabs.getByRole('link', { name: tab, exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  )
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
}

test.describe('Tabs between the pages of a section', () => {
  test('lead an admin to every one of them', async ({ adminPage: page }) => {
    await visit(page, '/appointments', 'Queue', /\/appointments\/queue$/)
    await visit(page, '/appointments', 'Waitlist', /\/appointments\/waitlist$/)
    await visit(page, '/communications', 'Analytics', /\/communications\/analytics$/)
    await visit(page, '/communications', 'Automations', /\/communications\/automations$/)
    await visit(page, '/communications', 'Feedback', /\/communications\/feedback$/)
    await visit(page, '/staff', 'Invites', /\/staff\/invites$/)
    await visit(page, '/reports', 'Audit Log', /\/reports\/audit-log$/)
  })

  test('lead the front desk to the queue and the waitlist, and offer no admin pages', async ({
    receptionistPage: page,
  }) => {
    await visit(page, '/appointments', 'Queue', /\/appointments\/queue$/)
    await visit(page, '/appointments', 'Waitlist', /\/appointments\/waitlist$/)
    await page.goto('/communications')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('navigation', { name: /^Pages in/ })).toHaveCount(0)
    // Typing the address doesn't help either
    await page.goto('/communications/automations')
    await expect(page).toHaveURL(/\/dashboard$/)
  })

  test('the settings page leads to the AI and pricing pages', async ({ adminPage: page }) => {
    for (const [name, url] of [
      ['AI Features', /\/settings\/ai$/],
      ['Pricing Advisor', /\/settings\/pricing$/],
    ] as const) {
      await page.goto('/settings')
      await page.getByRole('link', { name }).click()
      await expect(page).toHaveURL(url)
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    }
  })
})
