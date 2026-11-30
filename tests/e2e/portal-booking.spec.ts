import { test, expect } from './fixtures/auth'
import { signInPatient } from './fixtures/portal'

// Booking from the patient portal. It is for signed-in patients: the doctors
// and free times come from the patient's own clinic.
test.describe('Patient portal booking', () => {
  test('sends a visitor who is not signed in to the portal sign-in', async ({ page }) => {
    await page.goto('/portal/book')
    await expect(page).toHaveURL(/\/portal\/login/)
  })

  test('lets a patient pick a doctor, a day and a free time', async ({
    adminPage,
    browser,
    baseURL,
  }) => {
    const portal = await browser.newContext({
      baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': `10.250.${Date.now() % 250}.${Date.now() % 199}` },
    })
    await signInPatient(adminPage.request, portal, baseURL!)
    const page = await portal.newPage()

    await page.goto('/portal/book')
    await expect(page.getByRole('heading', { name: 'Book Appointment' })).toBeVisible()
    await page.getByText('Dr. Priya Kumar').click()
    await page.getByRole('button', { name: 'Continue' }).click()

    // Next Monday: the seeded clinic is open 09:00–20:00 on weekdays. The
    // clinic's hours are stored per weekday, which the slot routes once
    // failed to read (a 500, so no times were ever offered).
    const monday = new Date()
    monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7))
    await page.locator('input[type="date"]').fill(monday.toISOString().slice(0, 10))

    const slot = page.getByRole('button', { name: /^\d{2}:\d{2}$/ }).and(page.locator(':enabled'))
    await expect(slot.first()).toBeVisible({ timeout: 15000 })
    const time = (await slot.first().textContent())!.trim()
    expect(time >= '09:00' && time < '20:00').toBe(true)
    await slot.first().click()
    await page.getByRole('button', { name: 'Continue' }).click()

    await expect(page.getByText('Confirm Booking').first()).toBeVisible()
    await expect(page.getByText(time)).toBeVisible()
    await portal.close()
  })
})
