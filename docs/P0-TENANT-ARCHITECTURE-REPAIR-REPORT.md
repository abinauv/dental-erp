# DentEmpire — P0 Tenant Architecture Repair Report

**Branch:** `dentempire/tenant-p0-repair` (based on `075de61`)
**Base branch:** `main` at `b712057` (untouched)
**Deliverable:** final report for the P0 tenant-architecture repair sprint

This report covers the code repair, the tests that validate it, the database
design follow-up, known remaining bypasses, and rollback guidance. It is
written after the full test suite run; the only failing tests are the four
stale assertions in the preserved, untracked user test
`tests/tenant-isolation-adversarial.test.ts`.

## 1. Scope and objective

The sprint repaired tenant isolation for the DentEmpire Prisma stack
(Prisma 7.10.1, MySQL/MariaDB driver adapter) without changing branding,
Arabic localization, production deployment, or tenant migrations. It made
tenant scope explicit, removed fail-open behavior, forced clinic `hospitalId`
on every tenant-owned write, validated relation ownership, preserved Prisma
argument validation, kept audit logging real, and hardened public/background
routes (booking, OTP, payment links/webhooks, email tracking, device
registration, cron, outbox, queue jobs).

## 2. Summary of the repair

### P0-1 — explicit context architecture

- `lib/audit-context.ts` now has explicit, discriminated execution contexts:
  `tenant`, allowlisted-reason `system`, restricted `capability`, and a
  reserved `platform-admin`. There is no generic bypass flag.
- `runWithTenantContext`, `runWithSystemContext`, `runWithCapabilityContext`,
  and `runWithPlatformAdminContext` enter the matching context. Legacy
  `runAsAuditActor({ hospitalId })` is kept as tenant-context compatibility;
  an actor without `hospitalId` grants no tenant context.
- `withContext` refuses switching from one clinic-pinned context to another.
- Lazy Prisma queries (thenables) are wrapped so the ALS context is retained
  across `await`; interactive transaction clients are registered for
  relation-ownership validation.
- Raw SQL is denied unless an explicit, policy-allowlisted system context
  allows it.

### P0-2 — argument scoping and Prisma validation

- `lib/tenant-scope.ts` fixes the invalid Prisma 7.10.1 extension registration.
- Tenant-owned `where` operations get the active `hospitalId` merged in;
  `create`, `createMany`, and `createManyAndReturn` never get a `where`.
- Every `createMany` row is scoped; caller `hospitalId` overrides on create
  are forced to the active clinic, and `hospital` relations are rewritten to
  the active clinic instead of trusting the supplied connect id.
- Checked-style create payloads (with relation fields) keep their shape by
  injecting `hospital: { connect: { id: tenantId } }` rather than adding a
  scalar `hospitalId`.
- Real Prisma validation still runs: invalid create/createMany/update input
  throws `PrismaClientValidationError` before any SQL reaches the adapter.
- Relation references (scalar FKs and nested connect/set/update/create
  references) are verified against the active clinic; cross-tenant
  references fail with `TenantScopeError` code `CROSS_TENANT_REFERENCE`.
- `createManyAndReturn` is supported at the extension level, but the MySQL
  generated client does not expose the typed method.

### P0-3 — explicit contexts for background and public work

- Authenticated requests get a tenant context from auth helpers.
- Cron, outbox, communication-trigger, queue-worker, payment-webhook, signup,
  reporting, and password-policy paths use system contexts with an explicit
  reason and (where required) `hospitalId`.
- Public capability workflows (patient-otp, public-booking, payment-link,
  staff-invite, email-tracking) use restricted capability contexts with
  per-workflow model allowlists.
- Platform-admin is reserved and not used by any route.
- Background jobs process each clinic in its own pinned context and cannot
  become unrestricted global DB clients.
- Queue job payloads now require `hospitalId`; handlers enter a
  `queue-worker` system context pinned to that clinic.

### P0-5 — email signature lookup

- `generateEmailHTML(hospitalId, content)` now takes the clinic and requires
  the active context to match via `assertHospitalContextMatches`.
- The signature lookup is
  `where: { hospitalId, key: 'email.signature' }`.
- `loadConfig` also asserts the clinic context.
- `sendEmail` and `dispatchLog` assert the payload `hospitalId` against the
  active context.

### Route/service hardening

- `app/api/notifications/register-device/route.ts`: a push token already
  registered by another clinic is rejected (409); only the owning clinic can
  update/create it.
- `app/api/track/email/[id]/route.ts`: the tracking id is resolved under a
  narrow global lookup, then the update runs in an `email-tracking`
  capability context pinned to the owning clinic.
- `lib/services/outbox.service.ts` and `lib/services/communication-triggers.service.ts`
  iterate clinics and enter per-hospital system contexts; each row's
  `hospitalId` is used for lookups and sends.
- `lib/queue/jobs.ts` requires `payload.hospitalId` for send-email and
  send-sms jobs.
- Cron routes resolve clinics via the platform-global `Hospital` model,
  then pin each clinic's work with a system context.
- Lab order update validation now checks patient/vendor ownership.

## 3. Modified files

Repair changes (66 files):

```text
app/api/auth/[...all]/route.ts
app/api/auth/mobile-token/route.ts
app/api/cron/automations/route.ts
app/api/cron/briefing/route.ts
app/api/cron/cleanup/route.ts
app/api/cron/collections/route.ts
app/api/cron/inventory/route.ts
app/api/cron/recall/route.ts
app/api/cron/reminders/route.ts
app/api/dashboard/stats/route.ts
app/api/lab-orders/[id]/route.ts
app/api/notifications/register-device/route.ts
app/api/password-policy/route.ts
app/api/patient-portal/auth/send-otp/route.ts
app/api/patient-portal/auth/verify-otp/route.ts
app/api/payments/public-order/route.ts
app/api/payments/public-verify/route.ts
app/api/public/[slug]/book/route.ts
app/api/public/[slug]/doctors/route.ts
app/api/public/[slug]/slots/route.ts
app/api/public/invite/accept/route.ts
app/api/public/signup/route.ts
app/api/ready/route.ts
app/api/track/email/[id]/route.ts
app/api/webhooks/payment/[provider]/route.ts
app/pay/[token]/page.tsx
docs/P0-TENANT-ARCHITECTURE-REPAIR-REPORT.md
docs/TENANT-RELATIONAL-INTEGRITY-P0.md
lib/ai/command-executors.ts
lib/api-helpers.ts
lib/audit-context.ts
lib/audit-log.ts
lib/auth-credentials.ts
lib/auth-passwords.ts
lib/auth.ts
lib/i18n/request.ts
lib/password-policy.server.ts
lib/patient-auth.ts
lib/payment-gateways/index.ts
lib/prisma-client.ts
lib/prisma.ts
lib/queue/jobs.ts
lib/services/communication-triggers.service.ts
lib/services/email.service.ts
lib/services/outbox.service.ts
lib/services/sms.service.ts
lib/tenant-model-meta.ts
lib/tenant-scope.ts
messages/api/de-DE.json
proxy.ts
tests/api/cron-automations.test.ts
tests/api/cron-routes.test.ts
tests/api/email-tracking.test.ts
tests/api/lab-vendors-routes.test.ts
tests/api/notifications-register-device.test.ts
tests/api/public-slots-payment.test.ts
tests/lib/tenant-scope-real-prisma.test.ts
tests/lib/tenant-scope.test.ts
tests/unit/auth-credentials.test.ts
tests/unit/communication-triggers.test.ts
tests/unit/email-service.test.ts
tests/unit/mobile-token-auth.test.ts
tests/unit/outbox.test.ts
tests/unit/password-change-required.test.ts
tests/unit/queue.test.ts
tests/unit/sms-service.test.ts
```

Preserved untracked user files (not committed):

- `report 3.txt`
- `tests/tenant-isolation-adversarial.test.ts`

## 4. Defect corrections and before/after behavior

### P0-1: invalid Prisma 7.10.1 extension registration

- **Before:** the tenant-scope extension was registered in a way that broke
  real Prisma client usage.
- **After:** `lib/prisma.ts` composes the real generated client through a
  new `composeTenantClient()` factory in `lib/prisma-client.ts`
  (tenant-scope extension → audit-log extension → raw-SQL guard).

### P0-1: fail-open tenant scope

- **Before:** tenant-owned queries could run with no explicit context or
  silently unscoped.
- **After:** missing/malformed context throws `TenantScopeError`
  (`MISSING_CONTEXT` or `INVALID_CONTEXT`) before any SQL is sent.
  Platform-global models (`Hospital`, auth/session tables) remain available
  for their narrow global lookups.

### P0-2: `where` injection and row scoping

- **Before:** `create`/`createMany` could receive an invalid injected `where`,
  and `createMany` rows could be forced into another clinic.
- **After:** `where` is only added for operations whose Prisma argument
  schema supports it. `create`, `createMany`, and `createManyAndReturn` never
  get `where`; every row gets the active `hospitalId`.
- Real validation errors (missing required fields, unknown fields, invalid
  enum values, wrong types) throw `PrismaClientValidationError` and no
  SQL executes.

### P0-2: hospitalId overrides

- **Before:** a caller could pass `data.hospitalId = 'other'` or
  `hospital: { connect: { id: 'other' } }`.
- **After:** the extension rewrites the hospital connection/target to the
  active clinic. Checked-style create payloads remain valid by injecting
  `hospital: { connect: { id: tenantId } }` instead of mixing in
  `hospitalId`.

### P0-2: relation ownership validation

- **Before:** a child could reference a parent ID from another clinic.
- **After:** scalar FK and nested relation references are checked against
  the active clinic using the base client (or the active transaction client
  inside an interactive transaction). Cross-tenant references throw
  `CROSS_TENANT_REFERENCE`. Compound-unique connect values without an `id`
  throw `UNSUPPORTED_RELATION_CONNECT`.

### P0-3: fail-open contexts

- **Before:** background jobs, public flows, and raw SQL could run without an
  explicit authorized context.
- **After:** only the named explicit contexts are allowed:
  - `tenant` for authenticated clinic requests,
  - allowlisted `system` reasons for background/internal work,
  - restricted `capability` contexts for verified public workflows,
  - reserved `platform-admin` (unused by routes).
- Raw SQL is blocked unless an explicit policy allows it
  (`healthcheck`, or `reporting`/`cron` only with a `hospitalId`).

### P0-5: email signature lookup

- **Before:** the signature lookup had no `hospitalId`, so it could read
  another clinic's setting.
- **After:** the lookup is
  `where: { hospitalId, key: 'email.signature' }`, and
  `generateEmailHTML(hospitalId, content)` asserts the active context
  matches `hospitalId`.

### Route hardening

- **Push device takeover:** a token registered by another clinic is rejected
  with 409; only the owning clinic can update/create it.
- **Email tracking pixel:** the tracking id is resolved globally, then the
  `openedAt` update runs in an `email-tracking` capability context pinned to
  the owning clinic.
- **Queue jobs:** `send-email` and `send-sms` payloads require
  `hospitalId`; handlers enter a `queue-worker` system context.
- **Outbox/communication triggers:** each clinic is processed in its own
  system context; row and template lookups use the row's clinic `hospitalId`.
- **Lab order update:** patient/vendor ownership is checked before the
  transaction.

## 5. Real Prisma Client validation results

A new real-client test suite was added:

`tests/lib/tenant-scope-real-prisma.test.ts`

It constructs a real generated Prisma client (`PrismaClient` from
`lib/generated/prisma/client`) with a custom recording `SqlDriverAdapter`
(from `@prisma/driver-adapter-utils`) and the production composition
(`composeTenantClient`). No Prisma mock is used.

30 tests cover:

- Fail-closed: no context, actor without `hospitalId`, malformed context,
  and platform-global models without context.
- Query scoping: `findMany`, `findFirst`, `findUnique`, `updateMany`,
  `deleteMany`, and `User` queries; conflicting `where.hospitalId` values
  are neutralized to the active clinic.
- Create scoping: `data.hospitalId` overrides are forced; checked-style
  `hospital.connect` is rewritten; no `where` is injected into
  `createMany`; every `createMany` row is scoped.
- Real Prisma validation: invalid `create`, `createMany`, and `updateMany`
  inputs throw `PrismaClientValidationError` without executing SQL.
- `createManyAndReturn` extension behavior (the MySQL generated client does
  not expose the typed method).
- Cross-tenant relation rejection: scalar `patientId` and nested
  `patient.connect` to a patient owned by another clinic throw
  `CROSS_TENANT_REFERENCE`; a same-clinic reference is allowed.
- Nested create scoping: nested relation creates receive the active
  `hospitalId`.
- Interactive and batch transactions: tenant context is retained; reference
  validation inside an interactive transaction uses the transaction client.
- Audit logging: create/createMany produce real `AuditLog` inserts with the
  actor's clinic, user, and source.

Result: **30/30 passing**.

## 6. Test results

### Full suite

Command: `npx vitest run`

- **Test files:** 243
- **Tests:** 5007
- **Passed:** 5003
- **Failed:** 4
- The only failing file is `tests/tenant-isolation-adversarial.test.ts`
  (untracked, preserved user work). Its 4 failures assert the old
  vulnerable behavior:
  1. fail-open when no tenant actor exists,
  2. raw SQL unscaled,
  3. no `hospitalId` injected into nested relation creates,
  4. cross-clinic parent links allowed.
     All other 141 tests in that file pass.

### Focused suites

- `tests/lib/tenant-scope.test.ts` (5 tests) — pass
- `tests/lib/audit-log.test.ts` (24 tests) — pass
- `tests/lib/tenant-scope-real-prisma.test.ts` (30 tests) — pass
- `tests/unit/email-service.test.ts` (21 tests) — pass
- `tests/unit/communication-triggers.test.ts` (11 tests) — pass
- Combined focused run: **91/91 passing**

Also passing after updates: `tests/unit/outbox.test.ts` (13),
`tests/unit/queue.test.ts` (10),
`tests/unit/sms-service.test.ts` (22),
`tests/unit/auth-credentials.test.ts` (7),
`tests/unit/mobile-token-auth.test.ts` (6),
`tests/unit/password-change-required.test.ts` (9),
`tests/api/cron-automations.test.ts` (11),
`tests/api/cron-routes.test.ts` (32),
`tests/api/lab-vendors-routes.test.ts` (30),
`tests/api/public-slots-payment.test.ts` (20),
`tests/api/email-tracking.test.ts` (10),
`tests/api/notifications-register-device.test.ts` (9),
and `tests/unit/api-messages.test.ts` (10).

### MySQL integration

Not available in this environment: no `mysqld`, `mariadbd`, `mysql`,
`mariadb`, or `docker` binary was found. No live MySQL 8.4 instance was
created, so database-level FK/migration validation could not be run.

### Static checks

- Prettier: all 66 files touched by this sprint pass `prettier --check`.
  A repo-wide `prettier --check .` still flags 15 pre-existing files that
  this sprint did not touch (for example `app/api/invoices/route.ts`,
  `lib/invoice-validation.ts`, `lib/services/outlook-calendar.ts`, and
  several test files); none of the flagged files are part of this repair.
- ESLint: repo-wide `npx eslint .` reports 0 errors and 216 pre-existing
  warnings in unrelated files (for example `hooks/use-web-voice.ts`).
  No errors or warnings were reported for any changed file.
- TypeScript check: could not be completed. `npx tsc` resolves to
  `@typescript/native` and fails with `Unable to resolve
@typescript/typescript-android-arm64`; invoking the TypeScript 6 JS
  binary directly was killed by the Android/Termux memory limits. No
  reliable `tsc --noEmit` result is claimed.

## 7. Remaining bypasses and risks

1. **Preserved adversarial test.** `tests/tenant-isolation-adversarial.test.ts`
   is untracked user work and asserts the old behavior. Its 4 failing
   assertions are now intentionally violated by the repair; the file must not
   be modified or committed.
2. **Database-level composite FKs are still pending.** Application scoping
   and relation validation protect normal Prisma access, but corrupt rows
   written via raw SQL or imports are not yet prevented by the database.
   See `docs/TENANT-RELATIONAL-INTEGRITY-P0.md`.
3. **Scalar references without Prisma relations** (for example
   `SurveyResponse.patientId`, `PatientCommunicationPreference.patientId`,
   `InventoryItem.preferredSupplierId`, and similar columns) are not yet
   cross-checked by `validateReferences`; a data assessment is required.
4. **`createManyAndReturn`** is not exposed by the MySQL generated client.
   The extension supports the operation for completeness, but real
   client-level tests of it could not run.
5. **`platform-admin`** is reserved and not used by any route.
6. Raw SQL remains restricted to explicitly allowlisted system contexts
   (`healthcheck`, and `reporting`/`cron` only with a `hospitalId`).

## 8. DB migration recommendations

A design document was added:

`docs/TENANT-RELATIONAL-INTEGRITY-P0.md`

It proposes, but does **not** generate, a migration that:

- adds composite unique keys on tenant-owned parents
  (for example `@@unique([id, hospitalId])`);
- changes child relations to composite FKs such as
  `(patientId, hospitalId) -> Patient(id, hospitalId)`;
- adds the missing relations for
  `PatientCommunicationPreference.patient`,
  `SurveyResponse.patient`,
  and `SupplierItem.supplier`/`InventoryItem`;
- cleans or quarantines orphaned/cross-clinic rows in a data-fix step.

No migration was created or applied in this sprint.

## 9. Rollback instructions

Code changes are committed on branch
`dentempire/tenant-p0-repair`. To roll back the code repair after commit:

```bash
git revert --no-edit <commit-sha>
```

or check out the previous commit on that branch.

There are no Prisma schema migrations in this sprint, so no database
rollback is required for the code changes. For the proposed future
composite-FK migration:

1. Take a fresh backup (for example `mysqldump --single-transaction`).
2. Deploy the expand phase first (new indexes/constraints, data cleanup).
3. Verify orphan/cross-clinic counts are zero and the full test suite
   passes against a disposable MySQL 8.4 copy.
4. Only after verification, drop the redundant single-column constraints.

Rollback for the future migration: restore the backup, or drop the newly
added composite foreign keys and unique indexes (the original single-column
constraints remain if they were not contracted).

## 10. Remaining risks

- The Android/Termux environment could not complete a full TypeScript check.
- No live MySQL 8.4 instance was available for integration testing.
- The preserved adversarial test intentionally fails four assertions; it
  must remain unmodified and uncommitted.
- Composite-FK work may require Prisma Client regeneration and application
  call-site review after data assessment.

## 11. Preserved untracked files

- `report 3.txt`
- `tests/tenant-isolation-adversarial.test.ts`

These files were not modified and are not part of the commit.
