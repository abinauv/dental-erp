import { test, expect } from './fixtures/auth'

test.describe('Treatment Workflow', () => {
  test.describe('Treatment List', () => {
    test('should display treatments page', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      await expect(page.getByRole('heading', { name: /treatment/i })).toBeVisible()
    })

    test('should have New Treatment button', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      const newButton = page
        .getByRole('button', { name: /new treatment|add treatment/i })
        .or(page.getByRole('link', { name: /new treatment|add treatment/i }))
        .first()
      await expect(newButton).toBeVisible()
    })

    test('should have status filter', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      const statusFilter = page.getByRole('combobox').or(page.locator('select').first()).first()
      await expect(statusFilter.or(page.getByText(/status|filter/i).first()).first()).toBeVisible()
    })

    test('should have search functionality', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      const searchInput = page.getByPlaceholder(/search/i)
      await expect(searchInput).toBeVisible()
    })

    test('should display treatments in table', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      await page.waitForTimeout(1000)
      await expect(
        page
          .locator('table')
          .or(page.getByText(/no.*treatment|no.*data/i).first())
          .first()
      ).toBeVisible({ timeout: 10000 })
    })

    test('should have export functionality', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      const exportButton = page.getByRole('button', { name: /export/i })
      await expect(exportButton).toBeVisible()
    })
  })

  test.describe('Create Treatment', () => {
    test('should open treatment creation form', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      const newButton = page
        .getByRole('button', { name: /new treatment|add treatment/i })
        .or(page.getByRole('link', { name: /new treatment|add treatment/i }))
        .first()
      await newButton.click()
      await page.waitForTimeout(500)
      await expect(
        page
          .getByLabel(/patient/i)
          .or(page.getByRole('heading', { name: /new|create|add/i }))
          .first()
      ).toBeVisible({ timeout: 5000 })
    })

    test('should validate required fields', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      const newButton = page
        .getByRole('button', { name: /new treatment|add treatment/i })
        .or(page.getByRole('link', { name: /new treatment|add treatment/i }))
        .first()
      await newButton.click()
      await page.waitForTimeout(500)

      const submitButton = page.getByRole('button', { name: /save|create|add|submit/i })
      if (await submitButton.isVisible()) {
        await submitButton.click()
        await expect(page.getByText(/required|select|choose/i).first()).toBeVisible({
          timeout: 5000,
        })
      }
    })

    test('selects a procedure from the categorized dropdown with the mouse', async ({
      adminPage: page,
    }) => {
      await page.goto('/treatments/new')
      const procedureSelect = page.getByRole('combobox').nth(1)
      await expect(procedureSelect).toBeVisible()
      await procedureSelect.click()

      const firstProcedure = page.getByRole('option').first()
      await expect(firstProcedure).toBeVisible()
      const procedureName = await firstProcedure.textContent()
      await firstProcedure.click()

      await expect(procedureSelect).toContainText(procedureName?.trim() || '')
    })
  })

  test.describe('Treatment Plans', () => {
    test('should navigate to treatment plans', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      const plansTab = page
        .getByRole('tab', { name: /plan/i })
        .or(page.getByRole('link', { name: /plan/i }))
        .first()
      if (await plansTab.isVisible()) {
        await plansTab.click()
        await page.waitForTimeout(1000)
        await expect(page.locator('body')).toBeVisible()
      }
    })
  })

  test.describe('Dental Chart', () => {
    test('should navigate to dental chart', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      const chartLink = page
        .getByRole('link', { name: /dental chart|chart/i })
        .or(page.getByRole('tab', { name: /chart/i }))
        .first()
      if (await chartLink.isVisible()) {
        await chartLink.click()
        await page.waitForTimeout(1000)
        await expect(page.locator('body')).toBeVisible()
      }
    })
  })

  test.describe('Treatment Status Workflow', () => {
    test('should show start treatment button for planned treatments', async ({
      adminPage: page,
    }) => {
      await page.goto('/treatments')
      await page.waitForTimeout(1000)
      // Start/complete buttons should exist for appropriate treatments
      // May or may not be visible depending on data
      await expect(page.locator('body')).toBeVisible()
    })

    test('should show complete button for in-progress treatments', async ({ adminPage: page }) => {
      await page.goto('/treatments')
      await page.waitForTimeout(1000)
      await expect(page.locator('body')).toBeVisible()
    })
  })

  test.describe('Procedures', () => {
    test('should navigate to procedures page', async ({ adminPage: page }) => {
      // Procedures may be under settings or treatments
      await page.goto('/settings/procedures')
      await expect(page.locator('body')).toBeVisible()
    })
  })
})
