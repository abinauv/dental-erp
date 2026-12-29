# Sprint 1A implementation log

Branch: `dentempire/security-sprint-1a` (off `main`). `main` was not modified.

This log records every commit on the branch, what changed, which APIs and
database objects were touched, which tests were executed, and the remaining
risks.

## Commits

| Commit | Subject | Files changed | APIs changed | Database changes | Tests executed | Remaining risks |
| --- | --- | --- | --- | --- | --- | --- |
| `24d8993` | Sprint 1A device/survey hardening | device ingestion/auth, survey response auth/privacy, rate limits, zod validation | `/api/devices/data`, `/api/devices/status`, survey response routes | none | targeted Vitest runs; exact counts in the “Exact test results” section | none known |
| `6a32421` | rate limiter fails closed on Redis errors | rate-limit layer | none (shared) | none | targeted Vitest runs; exact counts in the “Exact test results” section | none known |
| `3bddc1f` | payment public-verify expiry/usedAt checks | payment public-verify route | `/api/payments/public-verify` | none | targeted Vitest runs; exact counts in the “Exact test results” section | none known |
| `62fcd97` | payment PUT rejects client status changes | payment detail/update route | `/api/payments/[id]` | none | targeted Vitest runs; exact counts in the “Exact test results” section | none known |
| `d6b8899` | invoice server-side tax/discount/status hardening | invoice create/update route | `/api/invoices`, `/api/invoices/[id]` | none | targeted Vitest runs; exact counts in the “Exact test results” section | none known |
| `60e7041` | configure and enforce payment webhook signing secrets | settings gateway route, webhook routes, payment gateway adapters, tests | `/api/settings/billing/gateway`, `/api/webhooks/payment/[provider]` | none | 6 files, 133 tests passed | webhook secret rotation and audit coverage remain to be verified end-to-end |
| `ea9d0f2` | sign calendar OAuth state and encrypt stored tokens | calendar integration auth/callback routes, calendar services, new libs, tests | `/api/integrations/google-calendar/auth`, `/api/integrations/google-calendar/callback`, Outlook equivalents | none (token columns now encrypted in place) | 4 files, 52 tests passed | token decryption compatibility and calendar resync need production verification |
| `9ec6873` | harden CORS and add CSP/HSTS/cross-origin headers | `next.config.js`, `proxy.ts`, new CSP lib, tests | all page/API responses | none | 7 files, 181 tests passed | CSP nonce propagation for dynamically rendered pages needs production verification |
| `80b1f6a` | gate AI mutations behind approval and redact PHI context | AI command/chat/suggestions routes, AI policy/privacy libs, tests | `/api/ai/command`, `/api/ai/chat`, `/api/ai/suggestions` | none | 7 files, 175 tests passed | approval expiry/revocation and AI PHI consent runtime need end-to-end checks |
| `22d0d6a` | validate manual invoice payments and avoid amount coercion bugs | invoice payment route, new test | `/api/invoices/[id]/payments` | none | 6 files, 116 tests passed | none known |
| `ac6633d` | scope the 13 tenant-less child models to a hospital (schema + migration) | `prisma/schema.prisma`, `prisma/seed.ts`, `prisma/migrations/20261229120000_tenant_scope_child_models/migration.sql` | none | added non-null `hospitalId` to `MedicalHistory`, `AppointmentReminder`, `TreatmentPlanItem`, `PrescriptionMedication`, `InvoiceItem`, `SupplierItem`, `PurchaseOrderItem`, `LabOrderHistory`, `LabOrderDocument`, `PaymentPlanSchedule`, `DeviceDataLog`, `SurveyResponse`, `PatientCommunicationPreference`; added `Hospital` FKs and compound `(hospitalId, parentId)` indexes; removed orphaned `PatientCommunicationPreference` rows | `npx prisma validate` and `npx prisma generate` (pass) | migration not executed against a live MySQL/MariaDB database |
| `3d4afd8` | central tenant-scope Prisma extension | `lib/tenant-scope.ts`, `lib/prisma.ts`, `tests/lib/tenant-scope.test.ts` | none | none (Prisma client-level only) | `npx vitest run tests/lib/tenant-scope.test.ts` → 1 file, 5 tests passed | full typecheck unavailable (tsc OOM on this Android environment) |
| `d44d7f1` | explicit `hospitalId` scoping in routes/services and test expectations | route/service updates: `app/api/communications/feedback/analytics/route.ts`, `app/api/communications/surveys/[id]/responses/route.ts`, `app/api/cron/collections/route.ts`, `app/api/cron/reminders/route.ts`, `app/api/devices/data/route.ts`, `app/api/invoices/[id]/route.ts`, `app/api/invoices/route.ts`, `app/api/lab-orders/[id]/route.ts`, `app/api/lab-orders/[id]/status/route.ts`, `app/api/patients/route.ts`, `app/api/payment-plans/[id]/pay/route.ts`, `app/api/payment-plans/[id]/route.ts`, `app/api/payment-plans/route.ts`, `app/api/prescriptions/route.ts`, `app/api/treatment-plans/[id]/route.ts`, `app/api/treatment-plans/route.ts`, `lib/ai/command-executors.ts`, `lib/services/communication-triggers.service.ts`, `lib/services/email.service.ts`, `lib/services/outbox.service.ts`, `lib/services/sms.service.ts`; tests: `tests/api/devices-routes.test.ts`, `tests/comprehensive/patients.comprehensive.test.ts` | none new (existing routes; behavior preserved, child models now require `hospitalId`) | none | targeted Vitest runs; exact counts in the “Tests executed for the tenant-scoping work” section; full suite: 4823 of 4826 | 2 pre-existing `tests/unit/api-messages.test.ts` failures; migration not run on a live database |

Exact test results (from the branch history; these are the recorded results
for the pre-existing commits):

- `npx vitest run tests/unit/rate-limit.test.ts tests/unit/rate-limit-redis-failure.test.ts tests/api/payments-public-verify-expiry.test.ts tests/api/public-slots-payment.test.ts tests/api/devices-routes.test.ts tests/api/surveys-detail-responses.test.ts` → 6 files, 79 tests passed.
- `npx vitest run tests/api/payments-detail-refund.test.ts tests/api/payments-routes.test.ts tests/api/public-slots-payment.test.ts tests/api/payment-verify-link.test.ts` → 4 files, 73 tests passed.
- `npx vitest run tests/api/invoices-tax.test.ts tests/comprehensive/invoices.comprehensive.test.ts tests/api-validation/api-validation.test.ts` → 3 files, 92 tests passed.

## Tests executed for the tenant-scoping work

- `npx vitest run tests/lib/tenant-scope.test.ts tests/api/devices-routes.test.ts` → 2 files, 31 tests passed.
- `npx vitest run tests/api/surveys-detail-responses.test.ts tests/api/communications-analytics.test.ts tests/api/cron-routes.test.ts tests/api/invoices-tax.test.ts` → 4 files, 73 tests passed.
- `npx vitest run tests/api/lab-order-status.test.ts tests/api/payment-plans.test.ts tests/api/treatments-extended.test.ts tests/api/prescriptions-detail.test.ts tests/api/patients.test.ts` → 5 files, 83 tests passed.
- `npx vitest run tests/comprehensive/patients.comprehensive.test.ts` → 1 file, 26 tests passed (expected nested `medicalHistory.create` data updated to include `hospitalId`).
- `npx vitest run` (full suite) → 241 files, 4826 tests; 4823 passed, 3 failed at the time. The 3 failures were:
  - `tests/comprehensive/patients.comprehensive.test.ts` > “should create patient with medical history”: the test expectation needed the nested `hospitalId` in the expected `medicalHistory.create` data (this change updated that expectation; the file now passes).
  - `tests/unit/api-messages.test.ts` (2 failures): these fail on `main`/HEAD as well. The literals “Cannot change payment status from {from} to {to}” and “deviceId and data are required” do not exist in any source file, and several other route literals are missing from `messages/api/de-DE.json`. Pre-existing and unrelated to tenant scoping.

## Remaining risks

- The migration has not been executed against a live MySQL/MariaDB database in this environment.
- Some nested writes still rely on the central tenant-scope extension rather than explicit `hospitalId`; the explicit updates above cover the known call sites.
- Full typecheck could not run because `tsc` exhausts the Android memory limit; no claims are made about type safety without execution.
- The 13 tenant-less models are now tenant-scoped, but cross-tenant access for every query still depends on the central extension and explicit filters.
- `PatientCommunicationPreference` orphan rows were deleted; production data should be backed up before deployment.
- `tests/unit/api-messages.test.ts` fails on `main`/HEAD (missing German catalog entries and literals that do not exist in source); it is pre-existing and unrelated to this work.

## Rollback

The schema migration is additive: to roll back, drop the added `hospitalId`
columns, the added foreign keys, and the added indexes, or restore the
database backup taken before deployment.
