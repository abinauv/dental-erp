import { test, expect, login } from './fixtures/auth'

// A newly signed-up clinic sets itself up in the onboarding wizard (#117: the
// wizard used to redirect to itself and show a blank page). The seed's clinic
// is already set up, so this is the only test that sees the wizard.
test.describe('Onboarding a new clinic', () => {
  test('signs up, sets up the clinic in the wizard, and reaches the dashboard', async ({
    page,
  }) => {
    const id = Date.now()
    const email = `onboarding-${id}@example.com`
    const password = 'Onboard@2026'

    await page.goto('/signup')
    await page.getByLabel(/clinic name/i).fill(`Onboarding Clinic ${id}`)
    await page.getByLabel(/your name/i).fill('Owner Test')
    await page.getByLabel(/^email/i).fill(email)
    await page.getByLabel(/phone/i).fill('9876500000')
    await page.getByLabel(/^password$/i).fill(password)
    await page.getByLabel(/confirm password/i).fill(password)
    await page.getByRole('button', { name: /create account/i }).click()
    await expect(page).toHaveURL(/\/verify-email/)

    await login(page, email, password)
    await expect(page).toHaveURL(/\/onboarding/)
    await expect(page.getByText('Clinic Details').first()).toBeVisible()

    // The clinic details are required before moving on.
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(page.getByLabel(/address/i)).toBeVisible()

    await page.getByLabel(/address/i).fill('12, Main Road')
    await page.getByLabel(/city/i).fill('Chennai')
    await page.locator('#state').click()
    await page.getByRole('option', { name: 'Tamil Nadu' }).click()
    await page.getByLabel(/pincode/i).fill('600001')
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(page.getByText('Working Hours').first()).toBeVisible()
    await page.getByRole('button', { name: 'Next', exact: true }).click()

    // Payment Setup is a step of its own, not skipped by the Next click.
    await page.getByLabel(/upi id/i).fill('newclinic@upi')
    await page.getByRole('button', { name: /complete setup/i }).click()

    await expect(page.getByRole('heading', { name: 'Setup Complete!' })).toBeVisible({
      timeout: 15000,
    })
    const saved = await (await page.request.get('/api/onboarding')).json()
    expect(saved).toMatchObject({
      onboardingCompleted: true,
      address: '12, Main Road',
      state: 'Tamil Nadu',
      upiId: 'newclinic@upi',
    })
    await page.getByRole('button', { name: /go to dashboard/i }).click()
    await expect(page).toHaveURL(/\/dashboard/)

    // Set up now: the wizard sends the clinic on to the dashboard.
    await page.goto('/onboarding')
    await expect(page).toHaveURL(/\/dashboard/)
  })
})
