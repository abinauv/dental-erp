<div align="center">

<img src="app/icon.svg" width="88" height="88" alt="DentalERP logo" />

# DentalERP

### Free, open-source dental clinic and hospital management software

AI-powered practice management for dental clinics in India and beyond: patient
records, dental charting, appointments, GST billing, a patient portal and
tele-dentistry. Self-hosted, so patient data stays on your own server.

[![Latest release](https://img.shields.io/github/v/release/abinauv/dental-erp?sort=semver&label=release)](https://github.com/abinauv/dental-erp/releases)
[![CI](https://github.com/abinauv/dental-erp/actions/workflows/ci.yml/badge.svg)](https://github.com/abinauv/dental-erp/actions/workflows/ci.yml)
[![CodeQL](https://github.com/abinauv/dental-erp/actions/workflows/codeql.yml/badge.svg)](https://github.com/abinauv/dental-erp/actions/workflows/codeql.yml)
[![Docker image](https://img.shields.io/badge/ghcr.io-dental--erp-2496ED?logo=docker&logoColor=white)](https://github.com/abinauv/dental-erp/pkgs/container/dental-erp)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/abinauv/dental-erp?style=flat&logo=github)](https://github.com/abinauv/dental-erp/stargazers)

[Quick start](#quick-start) · [Features](#features) · [Screenshots](#screenshots) · [Self-hosting guide](SELF_HOSTING.md) · [FAQ](#faq) · [Changelog](CHANGELOG.md)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.png" />
  <img src="docs/images/dashboard-light.png" alt="DentalERP dashboard with today's appointments, revenue and upcoming visits" width="900" />
</picture>

</div>

## What is DentalERP?

DentalERP is a free, open-source practice management system for dental clinics
and multi-chair dental hospitals. It runs the whole clinic in one place: patient
records and medical history, an interactive dental chart, appointments, treatment
plans, prescriptions, GST-compliant invoices and payments, insurance claims, lab
orders, inventory, staff and reports, plus a patient portal and video
consultations. It is built with Next.js, Prisma and MySQL, ships as a Docker
image, and is released under the MIT license, so a clinic can run it on its own
server at no cost.

## Why DentalERP?

- **Free and open source.** MIT-licensed, with no per-seat fees, no feature
  tiers and no lock-in.
- **Your data stays with you.** You host it: on a small VPS, an office server or
  a Raspberry Pi (images for `amd64` and `arm64`).
- **Built for Indian clinics.** GST invoicing (CGST/SGST), amounts in words,
  Razorpay, PhonePe and Paytm payments, Indian SMS gateways, and the
  9 AM–9 PM rule for promotional SMS.
- **Ready for other countries.** EU VAT and US sales tax, US English and German,
  and per-clinic currency, time zone and date formats.
- **AI where it helps.** 15 built-in assistants, from treatment advice to
  no-show prediction and cash-flow forecasts, using OpenRouter, Anthropic or
  AWS Bedrock. Optional: everything works without them.
- **Built to run for years.** Database migrations on every upgrade, backup and
  restore scripts, health checks, and more than 4,600 automated tests with code
  scanning on every change.

## Features

### Clinical

- **Patient records**: demographics, medical history, allergies, documents and
  a full visit timeline
- **Interactive dental chart** (FDI notation) with conditions per tooth
- **Treatments and treatment plans** with a procedure catalogue and
  follow-ups
- **Digital prescriptions** with a medication catalogue, printable
- **Clinical forms and consent**, with AI-drafted consent forms
- **Video consultations** for tele-dentistry (Jitsi or Daily.co)
- **Sterilization tracking**: instruments, cycles and compliance logs

### Front desk

- **Appointments**: list and calendar views, chairs, check-in and check-out, a
  live queue and a waitlist
- **Online booking** and a **patient portal**: patients sign in with a one-time
  SMS code to see appointments, bills, prescriptions and records
- **Reminders and messages**: SMS (MSG91, TextLocal, Fast2SMS, Twilio) and email,
  sent now or scheduled for later, with templates and automations

### Billing and payments

- **Invoices** with GST, EU VAT or US sales tax, discounts, payment terms and
  printing
- **Payments** by cash, card, UPI and more; refunds; **online payment links**
  through Razorpay, PhonePe or Paytm
- **Payment plans** (EMI) with instalment tracking
- **Insurance**: policies, pre-authorizations and claims from submission to
  settlement
- **Billing reports**: revenue, collections and outstanding invoices by age

### Operations

- **Inventory**: stock levels, batches and expiry, suppliers, low-stock alerts
  and AI demand forecasts
- **Lab orders** with vendors, status history and documents
- **Staff**: roles and permissions, shifts, attendance and leave
- **Devices**: connected medical equipment and its readings
- **Reports and analytics**, with natural-language questions answered by AI
- **CRM**: patient segments, loyalty points, memberships and referrals

### AI assistants

Treatment advisor · Smart scheduler · No-show predictor · Patient intake ·
Billing agent · Insurance claim analyzer · Consent generator · Lab coordinator ·
Inventory manager · Inventory forecaster · Cash-flow forecaster · Patient
segmentation · Dynamic pricing · Clinic analyst · Virtual receptionist for
patient chat

### Administration and security

- **Multiple clinics** on one installation, each with its own data, settings,
  email and SMS accounts
- **Role-based access** for admins, doctors, receptionists, accountants and lab
  technicians
- **Single sign-on** with any OpenID Connect provider (optional)
- **Password policy** per clinic, self-service password reset, and enforced
  password changes for accounts an admin set up
- **Audit log** of who changed what: every change to clinic records with its
  old and new values, plus sign-ins, AI actions and data imports
- **Encrypted** payment-gateway credentials
- **Data import** from CSV, Excel or PDF, and backup export

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/appointments.png" alt="Appointment list with chair, type and status for each visit" /><br /><sub><b>Appointments</b>: chairs, types and statuses at a glance</sub></td>
    <td width="50%"><img src="docs/images/patient.png" alt="Patient record with an interactive FDI dental chart" /><br /><sub><b>Dental chart</b>: an interactive FDI chart in each patient record</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/invoice.png" alt="GST invoice with CGST and SGST breakdown and amount in words" /><br /><sub><b>GST invoice</b>: CGST/SGST breakdown, payments and the amount in words</sub></td>
    <td width="50%"><img src="docs/images/reports.png" alt="Reports dashboard with an AI natural-language report builder" /><br /><sub><b>Reports</b>: analytics and AI-built reports from plain-English questions</sub></td>
  </tr>
</table>

## Quick start

### Run it for your clinic (Docker)

You need a server with Docker. There is nothing to build:

```bash
mkdir -p /opt/dental-erp && cd /opt/dental-erp
curl -fsSLO https://raw.githubusercontent.com/abinauv/dental-erp/main/docker-compose.yml
curl -fsSL  https://raw.githubusercontent.com/abinauv/dental-erp/main/.env.production.example -o .env
# fill in .env (each required value says how to generate it), then:
docker compose up -d
```

This pulls the published image from `ghcr.io/abinauv/dental-erp`, waits for
MySQL, applies the database migrations and starts the app on port 3000. Open it
and sign up to create your clinic and its admin account. Add
`-f docker-compose.caddy.yml` for HTTPS with automatic certificates.

**[SELF_HOSTING.md](SELF_HOSTING.md)** is the full guide: configuration, HTTPS,
email, backups and restores, upgrades and troubleshooting.

### Try it or develop locally

```bash
git clone https://github.com/abinauv/dental-erp.git && cd dental-erp
npm install && cp .env.example .env
docker compose -f docker-compose.dev.yml up -d   # MySQL, Redis, MinIO, Mailpit
npx prisma migrate deploy && npx prisma db seed  # schema and a demo clinic
npm run dev
```

Sign in at <http://localhost:3000> as `admin@demo-dental.com` / `Admin@123`.
**[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)** covers the details.

## Tech stack

| Layer     | Technology                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Framework | [Next.js 16](https://nextjs.org/) (App Router), [React 19](https://react.dev/), [TypeScript](https://www.typescriptlang.org/)   |
| Database  | [MySQL 8](https://www.mysql.com/) with [Prisma 7](https://www.prisma.io/)                                                       |
| Auth      | [Better Auth](https://www.better-auth.com/): email and password, optional OpenID Connect SSO                                    |
| UI        | [Tailwind CSS 4](https://tailwindcss.com/), [Radix UI](https://www.radix-ui.com/), [shadcn/ui](https://ui.shadcn.com/)          |
| i18n      | [next-intl](https://next-intl.dev/): en-IN, en-US and de-DE                                                                     |
| AI        | [OpenRouter](https://openrouter.ai/), [Anthropic](https://www.anthropic.com/) or [AWS Bedrock](https://aws.amazon.com/bedrock/) |
| Jobs      | Built-in scheduler; optional [BullMQ](https://bullmq.io/) queue on Redis                                                        |
| Storage   | Local disk or any S3-compatible bucket                                                                                          |
| Testing   | [Vitest](https://vitest.dev/), [Testing Library](https://testing-library.com/), [Playwright](https://playwright.dev/)           |
| Delivery  | Multi-arch Docker images on GHCR, GitHub Actions, CodeQL                                                                        |

## Configuration

Every setting is an environment variable. [`.env.production.example`](.env.production.example)
lists them all with what each one does; these are the ones you must set:

| Variable          | What it is                                                     |
| ----------------- | -------------------------------------------------------------- |
| `NEXTAUTH_URL`    | The public URL people use to open the app                      |
| `NEXTAUTH_SECRET` | Random secret for signing sessions                             |
| `ENCRYPTION_KEY`  | 64 hex characters; encrypts stored payment-gateway credentials |
| `CRON_SECRET`     | Protects the scheduled-job endpoints                           |
| `MYSQL_*`         | Database credentials (Docker Compose builds `DATABASE_URL`)    |

Email and SMS are set up per clinic in **Settings → Communications**; the
`SMTP_*` variables are a server-wide fallback for email.

## Documentation

| Guide                                    | What it covers                                               |
| ---------------------------------------- | ------------------------------------------------------------ |
| [Self-hosting](SELF_HOSTING.md)          | Installing, HTTPS, email, backups, upgrades, troubleshooting |
| [Development](docs/DEVELOPMENT.md)       | Running from source, the dev services, scripts, tests        |
| [File storage](docs/STORAGE.md)          | Local disk or S3, and moving between them                    |
| [Localization](docs/LOCALIZATION.md)     | Languages, tax systems, translating the UI and API messages  |
| [Infrastructure](docs/INFRASTRUCTURE.md) | How DentalERP is packaged and deployed, and what comes next  |
| [Changelog](CHANGELOG.md)                | What changed in each release, and how to upgrade             |

## FAQ

**Is DentalERP really free?**
Yes. It is open source under the MIT license: you can use it in any number of
clinics, change it and redistribute it, without fees or limits on patients,
staff or features.

**Can it handle more than one clinic or branch?**
Yes. One installation can host several clinics, each with its own patients,
staff, settings, email and SMS accounts, and data isolated from the others.

**Does it do GST billing?**
Yes. Invoices calculate CGST and SGST, show the tax breakdown and the amount in
words, and can be printed or paid online through Razorpay, PhonePe or Paytm.
Clinics in other countries can use EU VAT or US sales tax instead.

**Can clinics outside India use it?**
Yes. Each clinic chooses its language, currency and tax system. The interface
is available in English (India and US) and German, and more languages can be
added; see [docs/LOCALIZATION.md](docs/LOCALIZATION.md).

**Where is patient data stored, and is it secure?**
On your own server, in your own MySQL database: DentalERP is self-hosted, so no
patient data goes to a third party unless you turn on an integration such as an
AI provider. Access is role-based, every change to clinic records and every
sign-in is audit-logged, payment-gateway credentials are encrypted, and every
change to the code is scanned with CodeQL. Report vulnerabilities privately through [SECURITY.md](SECURITY.md).

**What do I need to run it?**
A server with Docker: a 2–4 GB VPS is enough for a single clinic, and the image
also runs on ARM machines such as a Raspberry Pi. You need a domain name for
HTTPS, and email (SMTP) is strongly recommended for password resets and
reminders.

**Do I have to use the AI features?**
No. They are optional and off until you add an API key for OpenRouter,
Anthropic or AWS Bedrock. The rest of the app works without them.

**How do I upgrade?**
Back up, change `DENTAL_ERP_VERSION` in `.env`, then `docker compose pull` and
`docker compose up -d`. Database migrations run automatically. The
[changelog](CHANGELOG.md) lists anything to check before each upgrade.

## SOLID review: what was found and fixed

A review of this codebase against the SOLID principles turned up four violations that were worth fixing. All four are now fixed. The changes are behaviour-preserving: the same AI intents, the same import flow, the same invoice maths, and the same public import paths for every caller.

Most of the codebase did not need this. The payment gateways (`lib/payment-gateways`), storage drivers (`lib/storage`) and tax providers (`lib/tax`) are already proper strategy/adapter implementations with one interface and one factory, and they are the model the rest of this work follows. The four problems below were the places where that discipline had not been applied.

### How they were found

1. **Size and responsibility scan.** Counted lines per file across `app/` and `lib/`, then read every non-test module over 500 lines end to end. That produced `lib/ai/command-executors.ts` (1,433 lines), `lib/billing-utils.ts` (809) and `app/api/data-import/commit/route.ts` (878).
2. **Dispatch scan.** Searched for `switch` statements and long `if`/`else` chains over a string or type key. Two of the three switches over a provider key were already correct, which is what made the two over command and entity names stand out as exceptions rather than house style.
3. **Dependency scan.** Searched for functions that accept a database client typed `any`, and for utility modules that both compute and fetch (a `prisma.` call inside a `-utils` module). That found `generateInvoiceNo(prisma: any, ...)` and its two siblings.
4. **Import-graph check.** For each suspicious module, listed its importers and whether they were client components. `lib/billing-utils.ts` has 13 importers, 8 of them client components, which confirmed it held more than one concern rather than being a large but cohesive module.
5. **Duplicate-body check.** Compared function bodies inside each large module. The three document-number generators were identical apart from the model, the column and the prefix.

### What was found

**1. Single Responsibility: `lib/ai/command-executors.ts`**

One module held all 31 AI commands: patients, appointments, treatments, billing, inventory, lab, prescriptions, staff and analytics, 1,433 lines. Each command did its own input validation (lines 55-62), its own queries (`findPatient`, line 16), its own business rules (invoice tax and numbering, lines 573-601) and its own user-facing message formatting (line 618, see `execCreateInvoice`, lines 555-620).

Why it matters: a change to how invoices are calculated was a change to the same file that books appointments, and no command could be tested or reviewed on its own.

**2. Open/Closed: the `executeIntent` switch, same file, lines 1342-1430**

35 `case` labels for 31 handlers, including an alias (`generate_invoice` reusing `execCreateInvoice`, line 1382). Adding one command meant editing this function, and nothing tied the intent names the model is prompted with to the names this function accepted.

**3. Single Responsibility + Dependency Inversion + duplication: `lib/billing-utils.ts`**

809 lines holding five unrelated things: UI status and colour configs (line 19, line 554), money maths (`calculateInvoiceTotals`, line 303), display formatting (line 380), amount-in-words for printed invoices (line 603), report date-range presets (line 713), and database-reading document-number generators (lines 402-489).

The generators were the clearest defect. `generateInvoiceNo`, `generatePaymentNo` and `generateClaimNo` had identical bodies that differed only in the model, the column and the prefix, and each took `prisma: any`, so they depended on a whole concrete client they never used, with no type checking and no way to test a month boundary without a database.

**4. Open/Closed: `app/api/data-import/commit/route.ts`**

The `POST` handler (lines 13-224) did authentication, job loading, reading the uploaded file from storage, parsing, column mapping, row transformation, a seven-case `switch` on `entityType` (lines 91-141), error aggregation and the response, and the seven importers sat below it in the same 878-line file. Adding an importable entity type meant editing the route handler.

### What changed

| Before                                                        | After                                                                                                                                                                                                            |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/ai/command-executors.ts`, 1,433 lines, 31 commands       | `lib/ai/commands/`: one module per domain (patients, appointments, treatments, billing, inventory, lab, prescriptions, staff, analytics) plus `shared.ts` for the lookups they all use; largest module 255 lines |
| 35-branch `switch` in `executeIntent`                         | `INTENT_HANDLERS`, a single intent-to-handler table in `lib/ai/commands/index.ts`, with `hasIntent()` for callers that need to ask first                                                                         |
| `lib/billing-utils.ts`, 809 lines                             | `lib/billing/`: `status-config.ts`, `totals.ts`, `format.ts`, `date-ranges.ts`, `id-generators.ts`                                                                                                               |
| Three copy-pasted number generators taking `prisma: any`      | One `nextDocumentNumber({ delegate, field, prefix, now })` that depends on the single capability it needs, with the three old functions kept as thin typed wrappers                                              |
| `POST` doing orchestration and importing in one 878-line file | `route.ts` at 184 lines doing orchestration only; importers in `commit/importers.ts` behind an `IMPORT_RUNNERS` table                                                                                            |

The two public entry points, `lib/ai/command-executors.ts` and `lib/billing-utils.ts`, are now barrels that re-export the new modules, so no caller anywhere in the app had to change.

Two behaviour changes were made on purpose, both to turn a silent success into an honest failure:

- `/api/data-import/commit` now refuses a job whose `entityType` has no importer, marks the job failed and returns 400. The old switch had no `default`, so an unknown type imported nothing and reported success.
- `executeIntent` still returns `null` for an unknown intent, because `/api/ai/command` uses that null to fall back to a normal chat answer. The difference is that the table now makes the accepted names explicit and `hasIntent()` lets a caller ask instead of inferring from `null`.

### Verification

- `npx tsc --noEmit` over the touched areas: clean.
- `npx vitest run tests/unit/command-executors.test.ts tests/unit/billing-utils.test.ts tests/api/ai-routes.test.ts tests/api/data-import-commit.test.ts`: 151 tests passing, including the existing assertions for the `generate_invoice` alias, the `null` return for unknown intents, and the invoice totals.
- `npx eslint` and `npx prettier --check` on the changed paths: clean.

### Left alone, on purpose

- **Database access is still concrete.** Services and route handlers import the `prisma` singleton directly. Inverting that properly means threading a repository interface through most of the app, which is a much larger change than this review and not one to make without tests around every caller.
- **`nextNumber` in `lib/ai/commands/shared.ts`** still reaches for a model by name (`(prisma as any)[model]`). It is one line and fixing it properly needs a per-model counter, not a type change.
- **Page components.** Several `app/(dashboard)` pages are over 800 lines and mix data loading, state and layout. They are the next candidates, but they are UI work rather than a SOLID fix and were out of scope here.

## Contributing

Contributions are welcome: bug reports, fixes, translations and features. Read
[CONTRIBUTING.md](CONTRIBUTING.md) and the [development guide](docs/DEVELOPMENT.md),
then open an issue or a pull request. Please follow the
[code of conduct](CODE_OF_CONDUCT.md).

If DentalERP is useful to your clinic, a ⭐ on GitHub helps other clinics find it.

## Security

Please do **not** report security vulnerabilities in public issues. Follow the
[security policy](SECURITY.md) to report them privately.

## License

DentalERP is released under the [MIT License](LICENSE).

## Acknowledgments

Built on [Next.js](https://nextjs.org/), [Prisma](https://www.prisma.io/),
[Better Auth](https://www.better-auth.com/), [shadcn/ui](https://ui.shadcn.com/),
[Radix UI](https://www.radix-ui.com/), [next-intl](https://next-intl.dev/) and
[Recharts](https://recharts.org/), with thanks to everyone who has reported
issues and contributed code.

[![Star history chart](https://api.star-history.com/svg?repos=abinauv/dental-erp&type=Date)](https://star-history.com/#abinauv/dental-erp&Date)
