import { test, expect, login, TEST_DOCTOR } from './fixtures/auth'

test.describe('Allergies', () => {
  test('recorded at the front desk, in view when the doctor records a treatment', async ({
    receptionistPage: page,
    browser,
    extraHTTPHeaders,
  }) => {
    const label = page.getByRole('region', { name: 'Allergies' })

    // A new patient says what they are allergic to
    await page.goto('/patients/new')
    await page.getByLabel(/^First Name/).fill('Allergy')
    await page.getByLabel(/^Last Name/).fill(`Test${Date.now() % 100000}`)
    await page.getByLabel(/^Phone/).fill(`9${String(Date.now()).slice(-9)}`)
    await page.getByRole('radio', { name: 'Yes, the patient is allergic' }).click()
    await page
      .getByRole('button', { name: /save|create|register|add patient/i })
      .last()
      .click()
    await expect(page.getByText(/Write down what the patient is allergic to/).first()).toBeVisible()
    await page.getByLabel('Dental materials, latex').fill('Latex')
    await page
      .getByRole('button', { name: /save|create|register|add patient/i })
      .last()
      .click()
    await expect(page).toHaveURL(/\/patients\/c[a-z0-9]{20,}$/)
    await expect(label).toContainText('Allergic to: Latex (material)')
    const id = page.url().split('/').pop()

    // The doctor starts a treatment for this patient
    const doctor = await (await browser.newContext({ extraHTTPHeaders })).newPage()
    await login(doctor, TEST_DOCTOR.email, TEST_DOCTOR.password)
    await doctor.goto(`/treatments/new?patientId=${id}`)
    const atTheChair = doctor.getByRole('region', { name: 'Allergies' })
    await expect(atTheChair).toContainText('Latex')
    // and adds one without leaving the form
    await doctor.getByLabel(/chief complaint/i).fill('Broken filling')
    await atTheChair.getByRole('button', { name: 'Change' }).click()
    await doctor.getByLabel('Medicines').fill('Penicillin')
    await doctor.getByRole('button', { name: 'Save allergies' }).click()
    await expect(atTheChair).toContainText('Penicillin (medicine), Latex (material)')
    await expect(doctor.getByLabel(/chief complaint/i)).toHaveValue('Broken filling')
    // It stays in view at the end of the long form
    await doctor
      .getByRole('button', { name: /save|create|record/i })
      .last()
      .scrollIntoViewIfNeeded()
    await expect(atTheChair).toBeInViewport()
    await doctor.context().close()
  })

  test('that cannot be loaded do not look like "none"', async ({ doctorPage: page }) => {
    const { patients } = await (await page.request.get('/api/patients?limit=1')).json()
    await page.route('**/api/patients/*/allergies', (route) => route.abort())
    await page.goto(`/patients/${patients[0].id}`)
    const label = page.getByRole('region', { name: 'Allergies' })
    await expect(label).toContainText('could not be loaded')
    await page.unroute('**/api/patients/*/allergies')
    await label.getByRole('button', { name: 'Try again' }).click()
    await expect(label).toContainText(/Allergies not recorded|Allergic/)
  })
})
