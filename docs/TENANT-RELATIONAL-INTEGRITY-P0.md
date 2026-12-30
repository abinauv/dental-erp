# P0 Tenant Relational Integrity Design

This document records the safe database-level follow-up for tenant ownership
gaps found during the P0 tenant-architecture repair. **No migration is generated
or applied by this sprint.** Every proposal below must be assessed against real
clinic data and exercised on a disposable MySQL 8.4 copy before it is turned
into a migration.

## Why application scoping is not enough

The Prisma tenant-scope extension now forces `hospitalId` on queries and writes,
validates scalar foreign keys and nested relation writes, and fails closed when
no explicit context exists. That protects normal Prisma access, but it cannot
repair existing corrupt rows or guarantee that a child row and its parent belong
to the same clinic once data is written by raw SQL, imports, restores, or a bug
in validation.

The database must eventually enforce the invariant:

> For every tenant-owned child row, `child.hospitalId` must equal the
> `hospitalId` of every tenant-owned parent it references.

Existing single-column foreign keys only prove that the parent ID exists, not
that both rows belong to the same clinic.

## 1. Composite tenant foreign keys (target design)

### Pattern

For every tenant-owned parent table `Parent` that can be referenced by a
tenant-owned child:

1. Add a unique composite key on the parent (Prisma syntax):
   ```prisma
   @@unique([id, hospitalId])
   ```
   MySQL requires an index on the referenced column list; `(id, hospitalId)`
   may need an explicit unique index even though `id` is already the primary key.
2. Replace the child relation's single-column FK:
   ```prisma
   // before
   patient Patient @relation(fields: [patientId], references: [id])

   // target
   patient Patient @relation(
     fields: [patientId, hospitalId],
     references: [id, hospitalId],
     onDelete: Restrict
   )
   ```
3. Keep `hospitalId` non-null and do not allow the application to update it
   independently. Changing a child's clinic must be impossible while parent
   links exist.

### Scope of first migration candidate

The 13 child models scoped by `20261229120000_tenant_scope_child_models` are the
highest-priority candidates:

- `MedicalHistory` -> `Patient`
- `AppointmentReminder` -> `Appointment`
- `TreatmentPlanItem` -> `TreatmentPlan`
- `PrescriptionMedication` -> `Prescription`
- `InvoiceItem` -> `Invoice`
- `SupplierItem` -> `Supplier` and `InventoryItem`
- `PurchaseOrderItem` -> `PurchaseOrder` and `InventoryItem` (if referenced)
- `LabOrderHistory` -> `LabOrder`
- `LabOrderDocument` -> `LabOrder`
- `PaymentPlanSchedule` -> `PaymentPlan`
- `DeviceDataLog` -> `Device`
- `SurveyResponse` -> `Survey` and optionally `Patient`
- `PatientCommunicationPreference` -> `Patient`

Then extend the same pattern to other tenant-owned relations (for example
`LabOrder.patientId`, `Appointment.patientId`/`doctorId`/`hospitalId`,
`Invoice.patientId`, `Payment.invoiceId`, `Staff.userId`,
`CalendarIntegration.userId`, `PushDevice.userId`, and any relation where the
parent is tenant-owned). `User` is tenant-scoped in application policies even
though auth/session tables are platform-global; any tenant child pointing at
`User` needs the same treatment.

### Caveats before declaring a schema change

- Read the existing migration SQL and Prisma relations first; some scalar IDs
  have no Prisma `@relation` at all (see `SurveyResponse.patientId`,
  `PatientCommunicationPreference.patientId`, `InventoryItem.preferredSupplierId`).
  Adding a relation requires adding the opposite relation field on the parent
  and regenerating Prisma Client.
- MySQL requires referenced columns to be a unique key with exactly matching
  column order and compatible types/collations. Verify `VARCHAR(191)` and
  charset/collation consistency on every table.
- Prefer explicit `onDelete` behavior (`Restrict`/`NoAction` for shared parents,
  `Cascade` only where deleting a clinic aggregate is intended). For optional
  composite FKs where one column is nullable (for example
  `SurveyResponse.patientId`), MySQL's default `MATCH SIMPLE` skips enforcement
  when any FK column is NULL; confirm this on MySQL 8.4 and do not rely on
  `onDelete: SetNull` for the composite including non-null `hospitalId`.
- Redundant old single-column FKs can remain during an expand phase, but each
  extra FK adds write cost. Drop old constraints only after the composite
  constraints have been verified in staging and production-like clone runs.

## 2. Specific ownership gaps to close

### `PatientCommunicationPreference`

Current schema:

- columns: `id`, `hospitalId`, `patientId @unique`
- relation: only `hospital Hospital`; there is **no** relation to `Patient`
- application writes use both `hospitalId` and `patientId`, and lookups use
  `(hospitalId, patientId)`.

Recommended target:

- Add `patient Patient @relation(fields: [patientId, hospitalId], references: [id, hospitalId], onDelete: Cascade)` and the inverse optional relation on `Patient`.
- Keep a uniqueness rule that prevents duplicate preferences for a patient. A
  global `patientId @unique` may remain if patient IDs are globally unique across
  clinics; otherwise use `@@unique([hospitalId, patientId])` and confirm every
  call site includes `hospitalId` (the service already does).
- The latest migration deleted preference rows whose `patientId` had no `Patient`;
  before adding the FK, re-run orphan and cross-clinic checks because new rows
  or restored data may have appeared.

### `SurveyResponse`

Current schema:

- `hospitalId`, `surveyId`, and optional `patientId` with no Patient relation;
- `hospital` and `survey` single-column FKs;
- `patientId` is nullable because anonymous surveys are allowed.

Recommended target:

- Add composite FK to `Survey` on `(surveyId, hospitalId)`.
- For non-anonymous responses, add optional Patient relation on
  `(patientId, hospitalId)` with nullable `patientId` and a restrictive delete
  policy (or application-level anonymization/reassignment before patient
  deletion). Verify MySQL's NULL semantics on `(patientId, hospitalId)` so a
  non-null `patientId` is always checked against the same clinic; a nullable
  `patientId` with non-null `hospitalId` uses `MATCH SIMPLE` in InnoDB, but this
  must be tested against the target server version.
- Check whether survey creation/submission code ever writes a `patientId` from a
  different clinic; validate those paths and backfill or quarantine mismatched
  rows before adding the FK.

### `SupplierItem`

Current schema:

- `hospitalId`, `supplierId`, `itemId`
- single-column FKs to `Supplier` and `InventoryItem`
- `@@unique([supplierId, itemId])` is global, not clinic-qualified

Recommended target:

- Add composite FKs `(supplierId, hospitalId) -> Supplier(id, hospitalId)` and
  `(itemId, hospitalId) -> InventoryItem(id, hospitalId)`.
- Evaluate changing `@@unique([supplierId, itemId])` to
  `@@unique([hospitalId, supplierId, itemId])` after checking all upsert/query
  call sites; IDs are cuids today, but a clinic-qualified key makes intent
  explicit and avoids a future import reusing IDs across clinics.
- Also validate `InventoryItem.preferredSupplierId` (currently a scalar pointer
  without a relation) with a same-clinic Supplier composite FK or application
  check plus indexed validation.

## 3. Nested relation ownership validation (application layer, today)

`lib/tenant-scope.ts` now rejects writes whose referenced tenant-owned records do
not belong to the active clinic:

- scalar FK fields on the written model (e.g. `patientId`, `doctorId`);
- `connect`, `set`, `connectOrCreate.connect`, and nested `create`/`createMany`/
  `update`/`upsert` where clauses;
- `disconnect`, `delete`, and `deleteMany` shorthand/where ids;
- relation writes inside nested `create`/`update` payloads (recursively scoped
  with `hospitalId` and checked against the active clinic).

Validation uses the unscoped base Prisma client for read-only ownership checks
and prefers the active interactive-transaction client when one is registered, so
a row created earlier in the same transaction is visible. If the validator
client is missing, writes with tenant references fail with
`REFERENCE_VALIDATOR_UNAVAILABLE` rather than silently skipping validation.
Compound-unique `connect` values without an `id` fail with
`UNSUPPORTED_RELATION_CONNECT` because ownership cannot be verified.

Remaining application-layer limits to keep in mind while the DB work is pending:

- Relation `include`/`select` reads follow existing FKs; doing reads under a
  tenant-scoped parent query does not by itself filter a corrupt cross-clinic
  child. Composite FKs eliminate the corrupt state at the source.
- `where` filters containing relation filters (for example
  `where: { patient: { hospitalId: 'other' } }`) still get the top-level
  `hospitalId` filter injected, but the nested relation condition is not
  rewritten. Composite FKs prevent cross-clinic matching on valid data; add
  recursive where validation only if assessment finds a concrete gap.
- Raw SQL bypasses the Prisma model extension. Top-level `$queryRaw`/
  `$executeRaw` and transaction-client raw calls are blocked by the explicit
  context raw-SQL guard unless in an allowlisted system context; any new raw SQL
  must be reviewed rather than assumed scoped.

## 4. Data assessment checklist before writing a migration

Run these as read-only diagnostics on a production snapshot (never mutate
production during this sprint):

1. For every child->parent relation, find orphans:
   ```sql
   SELECT c.id, c.hospitalId, c.patientId
   FROM `Child` c
   LEFT JOIN `Patient` p ON p.id = c.patientId
   WHERE p.id IS NULL;
   ```
2. Find cross-clinic mismatches:
   ```sql
   SELECT c.id, c.hospitalId AS childHospital, p.hospitalId AS parentHospital
   FROM `Child` c
   JOIN `Patient` p ON p.id = c.patientId
   WHERE c.hospitalId <> p.hospitalId;
   ```
3. For each such model, record counts and sample IDs, decide policy:
   - backfill child `hospitalId` from its parent when the parent is authoritative;
   - quarantine or delete rows with no valid parent;
   - do not guess when two parents disagree.
4. Inspect MySQL version (`SELECT VERSION()`), `@@sql_mode`, default charset/
   collation, existing FK names, indexes, row counts/table sizes, and `ON DELETE`
   behavior. Latest target is MySQL 8.4 (also confirm compatibility with the
   deployment matrix in `docs/INFRASTRUCTURE.md`).
5. Check the generated Prisma schema diff after adding composite keys; ensure
   no unintended type/nullability changes or index churn.
6. Run the full test suite plus a disposable MySQL 8.4 integration run against a
   restored snapshot/copy **before** applying any DDL to real data.

## 5. Suggested migration sequence (proposal only — do not generate yet)

Use expand/migrate/contract per relation group, one deployable step at a time:

1. **Expand (non-destructive):** add required parent unique indexes
   `(id, hospitalId)`; clean or quarantine invalid rows in a separate reviewed
   data-fix step with backups; add composite FKs as `NOT VALID`-style staged
   validation where MySQL supports it (MySQL validates on creation; stage on a
   clone first).
2. **Application compatibility:** regenerate Prisma Client with the new
   relations; verify write APIs still pass validation, especially Prisma
   `connect` shapes and nullable optional relations; keep old single-column FKs
   until the composite set is proven.
3. **Verify:** re-run mismatch/orphan diagnostics (must return zero), run
   MySQL-backed integration tests and application smoke tests (booking, OTP,
   payments, lab orders, inventory, surveys, communications).
4. **Contract:** drop redundant single-column constraints/indexes only after a
   rollback window, or keep them if the operational cost is acceptable.
5. **Rollback:** restore from the pre-migration backup or run the documented
   inverse DDL (drop newly added composite FKs and unique indexes; old
   constraints remain if not yet contracted). Never rely on disabling
   `FOREIGN_KEY_CHECKS` to "fix" mismatches in production.

If any assessment step finds cross-clinic or orphaned data that cannot be
resolved deterministically, stop and report the dataset rather than shipping a
constraint that fails mid-migration.
