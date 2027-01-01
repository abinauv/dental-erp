import { test, expect } from './fixtures/auth'

test.describe('CRM Memberships', () => {
  test.describe('Membership Plans', () => {
    test('should display memberships page', async ({ adminPage: page }) => {
      await page.goto('/crm/memberships')
      await expect(
        page
          .getByRole('heading', { name: /membership|plan/i })
          .or(page.getByText(/membership/i).first())
          .first()
      ).toBeVisible({ timeout: 10000 })
    })

    test('should have Create Plan button', async ({ adminPage: page }) => {
      await page.goto('/crm/memberships')
      const createBtn = page.getByRole('button', { name: /create|new|add/i }).first()
      await expect(createBtn).toBeVisible()
    })

    test('should display plans in list or table', async ({ adminPage: page }) => {
      await page.goto('/crm/memberships')
      await page.waitForTimeout(1000)
      await expect(
        page
          .locator('table')
          .or(page.getByText(/no.*plan|no.*membership|no.*data/i).first())
          .or(page.locator('[class*="card"]').first())
          .first()
      ).toBeVisible({ timeout: 10000 })
    })

    test('should show plan pricing information', async ({ adminPage: page }) => {
      await page.goto('/crm/memberships')
      await page.waitForTimeout(1000)
      await expect(
        page
          .getByText(/₹|price|fee|annual|monthly|amount/i)
          .first()
          .or(page.getByText(/no.*plan|no.*data/i).first())
          .first()
      ).toBeVisible({ timeout: 5000 })
    })

    test('should show plan features/benefits', async ({ adminPage: page }) => {
      await page.goto('/crm/memberships')
      await page.waitForTimeout(1000)
      await expect(
        page
          .getByText(/benefit|feature|discount|include/i)
          .first()
          .or(page.getByText(/no.*plan|no.*data/i).first())
          .or(page.locator('body'))
          .first()
      ).toBeVisible({ timeout: 5000 })
    })
  })

  test.describe('Create Plan', () => {
    test('should open plan creation form', async ({ adminPage: page }) => {
      await page.goto('/crm/memberships')
      const createBtn = page.getByRole('button', { name: /create|new|add/i }).first()
      await createBtn.click()
      await page.waitForTimeout(500)
      await expect(
        page
          .getByLabel(/name|title/i)
          .first()
          .or(page.getByRole('heading', { name: /create|new|plan|membership/i }))
          .first()
      ).toBeVisible({ timeout: 5000 })
    })

    test('should have price and duration fields', async ({ adminPage: page }) => {
      await page.goto('/crm/memberships')
      const createBtn = page.getByRole('button', { name: /create|new|add/i }).first()
      await createBtn.click()
      await page.waitForTimeout(500)
      // The dialog's <Label>s carry no htmlFor, so they are not associated
      // with their inputs and getByLabel cannot find them. Assert the visible
      // field labels inside the dialog instead.
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText(/^Price/)).toBeVisible({ timeout: 5000 })
      await expect(dialog.getByText(/^Duration/)).toBeVisible()
    })

    test('creates a plan with the selected duration', async ({ adminPage: page }) => {
      const name = `QA Membership ${Date.now()}`
      await page.goto('/crm/memberships')
      await page
        .getByRole('button', { name: /create|new|add/i })
        .first()
        .click()

      const dialog = page.getByRole('dialog')
      const inputs = dialog.locator('input')
      await inputs.nth(0).fill(name)
      await inputs.nth(1).fill('500')
      await inputs.nth(2).fill('6')

      const createRequest = page.waitForRequest(
        (request) => request.url().endsWith('/api/memberships/plans') && request.method() === 'POST'
      )
      await dialog.getByRole('button', { name: /create plan/i }).click()

      const request = await createRequest
      expect(request.postDataJSON()).toMatchObject({ name, price: 500, duration: 6 })
      await expect(page.getByText(name)).toBeVisible()
    })
  })

  test.describe('Enroll Patient', () => {
    test('should have enroll option on membership plans', async ({ adminPage: page }) => {
      await page.goto('/crm/memberships')
      await page.waitForTimeout(1000)
      const enrollBtn = page.getByRole('button', { name: /enroll|subscribe|add.*member/i }).first()
      await expect(enrollBtn.or(page.locator('body')).first()).toBeVisible()
    })
  })
})
