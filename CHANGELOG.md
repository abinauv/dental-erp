# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

This changelog begins with the localization + infrastructure roadmap. Changes
before it are not itemized here; see the git history and the
[implementation plan](https://github.com/abinauv/dental-erp).

## [Unreleased]

## [3.6.0] - 2027-01-02

Allergies can be recorded at last, and stay in view wherever a patient is treated. The
medical history is shown by role, cancelling an invoice keeps it, and online payments are
offered through Razorpay only. One small database migration.

### Security

- **Who sees a patient's medical history depends on their role.** Admins, doctors and
  receptionists see all of it. Lab technicians see allergies and infection risks
  (hepatitis, HIV), now on the lab order too. Accountants see none of it. The same goes
  for the forms patients fill in, a dentist's notes in the timeline, the AI summary and
  the AI chat. Whoever sees less reads that it isn't shown to their role, so that nobody
  takes it for "nothing recorded".
- **The AI insights on the dashboard show only what your menus show.** Every role got
  all of them, with the clinic's billing and stock figures. Insights that cover the whole
  clinic, such as the morning briefing, are now for admins; money is for the roles with
  Billing or Reports, stock for admins, and patients by name for admins, doctors and
  receptionists. Insights and notifications you already have follow the same rule, and so
  do the AI's suggestions. The AI's stock forecast, which receptionists could call, and its
  patient segments with what each patient paid, which doctors could call, are for admins,
  like the pages they belong to.
- **The dashboard shows revenue to the roles with Billing or Reports only**: admins,
  doctors, receptionists and accountants. Lab technicians saw it too, on the dashboard and
  in the AI chat's daily summary. They now get a dashboard without money and without
  buttons to pages that they can't open.

### Added

- **Allergies, always in view.** Every page where you treat, plan, prescribe or book now
  shows the patient's allergies in one line that stays in view while you scroll, above
  all when recording a treatment, where they were missing until now. It
  - names the substance in red, or says that there is an allergy nobody wrote a
    substance for;
  - says "No known allergies" only if somebody asked, with the date;
  - says "Allergies not recorded. Ask the patient." for everybody else;
  - says so while it is still checking, and when the allergies can't be loaded.

  Lab technicians see it, too, together with the infection risks that are recorded
  (hepatitis, HIV). Accountants don't.

  The line costs a moment: with the processor slowed down four times, a patient's page
  appears after 0.96 seconds instead of 0.88. The line is asked for together with the
  patient, so that it isn't the last thing to appear.

- **A place to record allergies.** There was none: the app showed allergies but had no
  field for them. Admins, doctors and receptionists can now enter them when registering
  a patient, and later from the line itself, without leaving the page they are on. The
  app asks for the substance, or for a tick that the patient doesn't know it.
- **Tabs to pages that nothing led to**: Queue and Waitlist under Appointments, and for
  admins Analytics, Automations and Feedback under Communications, Invites under Staff
  and the Audit Log under Reports. Attendance and Leaves moved into the tabs, too.
  Settings now also lists AI Features and the Pricing Advisor.

### Changed

- **Appointments opens on today** instead of on the oldest visit. Arrows lead to the day
  before and after, "All dates" shows everything, and a search covers all dates unless
  you pick one. A change of filter starts on the first page again.
- Doctors see the waitlist, which they could already change.
- **Settings → Security shows only what works.** Password expiry, session timeout, login
  attempts, lockout, two-factor sign-in and the address lists could be set there and
  never had any effect. Password expiry and the address lists are gone. The page now
  says what applies to every login (signed out after 8 hours, at most 5 attempts a
  minute from one connection) and what isn't available yet. The password rules work as
  before. What you saved there earlier still does nothing, and won't start to by itself.
- **Online payments are offered through Razorpay only.** Payments through PhonePe and
  Paytm aren't recorded automatically, so both are hidden. If you have one of them
  switched on, it stays, and Settings → Billing and Billing → Payments tell you to check
  the payments in its dashboard.

### Fixed

- **Prescriptions never showed the patient's allergies**, neither while writing one nor
  on a saved one.
- **An empty medical history no longer reads like a clean one.** As soon as any record
  existed, the AI chat, the drug check, the risk score and the patient's page took empty
  fields for "no allergies" and "no illnesses". They now say "not recorded", part by
  part, and the drug check is green only when allergies, illnesses and medicines are all
  recorded. Video consultations show the whole history instead of a few illnesses.
- **Consent forms in the patient portal were cut off at the right edge on phones.** The
  signature field was wider than the screen, and pushed the text out of view.
- The app's icon and the file that describes it to phones were missing or led to the
  login page, so the app could not be added to a home screen with its icon.
- On phones, the "New Appointment" button above the queue was cut off.
- **Cancelling an invoice keeps it.** "Cancel Invoice" used to erase an invoice without
  payments, and with it its refunds and any checkout that was still open: money paid in
  one of them didn't show up anywhere. The invoice now stays as cancelled, with its
  number and its payments. Its payment plan ends, and its treatments can be billed again.
- An invoice with a payment plan or a payment link can be cancelled. It failed before.
- Reports leave cancelled invoices out of what was billed.

### Upgrading

- **Record your patients' allergies.** Until somebody does, the line says "not recorded"
  for almost everybody. That is no fault: it means that the app doesn't know. Answers
  that patients gave on an intake form are still found under Forms on the patient's page;
  they aren't taken over by themselves. [docs/ALLERGIES.md](docs/ALLERGIES.md) is a short
  guide for your team.
- The update adds one column to the database, for the date on which somebody asked.
  `docker compose up -d` does that by itself. It also clears the AI summaries of
  patients, which may have said "no allergies"; the next visit to the patient's page
  writes a new one. No configuration changes.
- **Did you rely on the settings that are gone?** An admin can give someone a temporary
  password under Staff, which they have to replace at their next sign-in. To allow only
  certain internet connections, use your firewall, a VPN or your reverse proxy.
- **Accountants and lab technicians see less of a patient's record now.** If someone
  needs the whole history for their work, an admin can change their role under Staff.
- **Lab technicians no longer see revenue on the dashboard.** There is nothing to set up.
  For a program of your own that reads `/api/dashboard/stats`: the answer says so in
  `moneyAccess` (`full` or `none`), and the amounts are missing then, not 0.
- **Do you use PhonePe or Paytm?** Compare the payments in its dashboard with your
  invoices, and record the missing ones on the invoice. Once you switch it off, it can't
  be switched on again for now.
- Treatments on invoices that were cancelled earlier show up as unbilled again.
- Tools or apps of your own: an answer about a patient says in `medicalAccess` what was
  left out (`full`, `alerts` or `none`). If `medicalHistory` is missing, it isn't shown;
  only `null` means that nothing is recorded.

## [3.5.0] - 2027-01-02

Makes the app faster, above all for clinics with years of records. One database
migration, which only adds indexes.

The figures are from an invented clinic with over 20,000 patients, 100,000
appointments and 60,000 invoices, 3.4.1 against this version on the same computer.
What was measured and how is in [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

### Changed

- **The dashboard, lists, searches and reports are faster in clinics with many
  records.** The dashboard's figures take 0.04 seconds instead of 0.4 to 1.2, the
  search bar 0.09 instead of 1.4 for a patient number, and a year's financial
  report 0.14 instead of 3.2. That report also kept everyone else waiting for 1.6
  seconds; now it is a few milliseconds.
- **Importing 3,000 patients takes 2 seconds instead of 32.** Rows are saved
  hundreds at a time. A row that can't be saved is still reported on its own, and
  doesn't stop the others. Payments are imported in smaller steps, so that
  payments at the desk and online get their numbers in between.
- **Pages are lighter.** The app's texts are a file the browser keeps, instead of
  part of every page: the HTML of the dashboard is 9 KB over the network instead
  of 76. The dashboard's figures appear before its charts.
- **Booking an appointment no longer downloads every patient.** The patient search
  asks the server as you type, and finds people by full name and email too.
- **Signing in no longer holds up everyone else.** Ten people signing in at once
  take 0.2 seconds instead of 0.6, and others wait 0.1 seconds instead of 0.5.
  Passwords are checked by compiled code (`@node-rs/bcrypt`, written in Rust).
  Existing passwords keep working and are stored as before.
- Records that share the same date or time may come in another order among
  themselves than before, so which of several equals make a list of five may differ.
  The dashboard lists appointment statuses in a fixed order.
- `GET /api/billing/reports` takes `details=false` with `type=outstanding` and
  `type=daily_collection`, to get the figures without the records behind them.

### Fixed

- **Lab orders, treatments and treatment plans couldn't be made for every patient.**
  Their forms knew only the 100 newest patients. They now search all of them, and
  open with the right patient when started from a patient's page.

### Security

- `unzipper`, which the spreadsheet library ExcelJS brings along, is now a version
  without the known flaw in unpacking archives to disk. The app never used that part.

### Upgrading

- **One migration**, `20270105120000_indexes_for_large_clinics`, adds eight indexes
  and changes no data. It took 3 seconds for the clinic above, and the app could be
  used meanwhile. Going back to 3.4.1 needs no change to the database.
- No configuration changes.
- Importing payments works as before and doesn't change their invoices: an imported
  invoice brings its own paid amount (the field "Amount already paid").

## [3.4.1] - 2027-01-02

Fixes for payments, installments, refunds and the patient portal, and for six everyday
problems. No database migration.

### Fixed

- **An invoice's paid amount stays right when two payments come in at the same moment**,
  or a payment and a refund. Both were saved, but the invoice counted only one, so its
  paid amount was too low. An online payment together with one at the desk could do this
  in every version since 2.0.0. Two payments at the desk do it in 3.3.3 and 3.4.0 only:
  before, the second one failed with an error, and the new payment numbers in 3.3.3 took
  that error away. For the same reason, one installment recorded by two people at once
  was saved twice.
- **A refunded online payment stays refunded.** When its confirmation arrived once
  more, it counted as received again, and the invoice as paid.
- **A refund of an online payment says what is left to do.** DentalERP records a
  refund and doesn't send money back, but it said "Refund processed successfully". It
  now asks you to send the money back in the gateway's dashboard.
- **Online payments are only offered to clinics that bill in rupees.** The gateways
  charge in rupees: elsewhere, a patient with a bill of 500 euros was charged 500
  rupees. An online payment is also credited only to the invoice whose checkout it
  was made in.
- **Installments can be paid in parts**, and count as paid when nothing is left of
  them. Any amount used to do, even 0.01, more than the installment, or a negative
  one.
- **An invoice is paid when its payments say so.** It can't be created or set to paid
  by hand any more, and amounts, discounts and tax rates are checked. An amount sent
  as text was joined to the paid amount instead of added.
- **The patient portal shows what is really due.** Its home page left out overdue
  invoices and all but the latest five, and a checkout that the patient had left
  without paying had a green tick in the list of payments.
- Lab → Vendors opens again when a vendor has no rating yet.
- Everyone can open their own profile page, not only admins.
- Receptionists get the list of insurers when they add a patient's insurance.
- The weekly patient recall job runs again.
- A treatment plan can have the same procedure for several teeth.
- Editing a patient saves the ID number, the age and who referred them.

### Upgrading

- No migrations and no configuration changes.
- **Your recorded payments and invoices stay exactly as they are.** The guide
  [Checking that invoices match their payments](docs/CHECKING_INVOICES.md) shows how to
  find invoices whose amounts went wrong before, and how to correct them.

## [3.4.0] - 2027-01-02

A security release: please update soon. On the server, each role now gets what its
menu shows and nothing more, and what patients and other clinics send in is checked
more strictly. No database migration.

### Security

- **Staff documents** (contracts, ID proofs) are for admins and the person they are
  about. Until now every role could list and open them.
- **Deleting is limited.** Only admins delete a patient or destroy a document for
  good. Admins and receptionists delete an appointment, until the patient has
  checked in. Every role could do all three through the API; the screens don't offer
  it.
- **The saved insurer portal password is no longer sent to the browser.** Billing →
  Insurance Providers keeps it when you leave the field blank. Saving the form used
  to erase it.
- **Uploaded files are checked by what they contain**, and a form signature must be
  a drawn image. A file or a form that a patient sends in can no longer run as a page
  of the app when staff open it, and that includes the ones you already have.
  Anything but ordinary images and PDFs is downloaded instead of opened.
- **One clinic's input can't slow the server down for everyone.** Shift times must be
  times of day, a leave request covers at most a year, and the fields of a message
  template are filled in as plain text.
- **Clinic sign-up closes once the server has a clinic.** Anyone who could open the
  address could create a clinic, and a login with it, on your server. Sign-up,
  invitations and email verification also limit how often one address can try.
- **The server follows the menu.** These were open to every role through the API and
  are now limited to the roles whose menu has them: inventory (admins), lab orders
  and vendors (admins, doctors, lab technicians), treatments, plans and prescriptions
  (admins, doctors), the AI drug check (admins, doctors), billing (admins,
  accountants, receptionists), reports (admins, accountants, doctors), messages and
  their history (admins, receptionists), video consultations (admins, doctors,
  receptionists), patient segments (admins).
- **Less personal data in replies.** A patient's ID number goes to admins and
  receptionists, and charges to everyone but lab technicians. Only admins get the
  clinic's bank account and PAN. Answers to an anonymous survey no longer name the
  patient.
- **Patients see the invoices you have issued, not your drafts**, in the portal and
  behind a payment link. A cancelled invoice is shown only if the patient has paid
  something on it, with nothing due. Online payment is refused for invoices that are
  drafts, cancelled or refunded.
- **Several clinics on one server:** a request can only refer to patients, staff,
  treatments, stock, vendors and templates of its own clinic.
- **A change of role or a deactivation counts at once**, on the web and in the
  mobile app. The role used to be taken from the sign-in: up to five minutes old on
  the web, up to eight hours old on a phone.
- **Sign-in limits are harder to get around.** Mobile sign-in and the patient portal
  count attempts per account, however the email address or the phone number is
  written. A portal code works once, and the portal no longer says whether a number
  belongs to a patient. Switching the portal off, or changing a patient's number,
  ends the sessions opened with it.
- After signing in, the app only goes on to its own pages. The demo login is shown in
  development only. Names in system emails are plain text, whatever was typed in.
  Video rooms have random names. Error messages no longer contain internal details.

### Fixed

- **Patients can sign in to the portal on a clinic network without https.** The
  sign-in cookie was marked for https only, so browsers dropped it.
- **A photo sent through the patient portal reaches the doctors.** The photo was
  stored, but the patient was told that the upload failed and no doctor got a notice.
- **Invoice and claim numbers count per clinic.** On a server with several clinics
  they shared one series, so one clinic's numbers moved on with another's, and the
  series stopped after 9999 in a month.
- Changing the steps of a treatment plan either works or leaves the plan as it was.
  A mistake in the list used to remove the steps.

### Upgrading

- No migrations, and nothing to configure for a server with one clinic.
- **Are you on 3.3.2 or older? Read the upgrade notes of 3.3.3 below first.** If you take
  online payments, save the app's log before you update.
- **Several clinics on one server?** To let new clinics sign up, set
  `CLINIC_SIGNUP="open"` in `.env`. Clinics that exist already aren't affected, and
  staff invitations work as before.
- **Does someone get "Forbidden" now?** Their role doesn't include that part of the
  app. An admin can change the role under Staff. Tools of your own that use the API
  need a login with the right role.
- On a server with several clinics, each clinic's next invoice number follows its own
  last one.

## [3.3.3] - 2027-01-02

Three important fixes: online payments could go missing, importing a file could save
wrong birth dates without a warning, and the AI drug check didn't know the patient's
allergies. Please update soon, and read the notes under Upgrading first if you take
online payments or have ever imported a file. No database migration.

### Fixed

- **Online payments could go missing in a clinic that also takes cash.** Each way of
  paying counted its payment numbers differently, and after a few online payments and
  then one in cash the next number was already taken. The app didn't save the order
  then, but opened the checkout all the same: the patient paid, and the invoice stayed
  open. Installments failed the same way, with an error. All payments now share one
  series of numbers, and a checkout opens only once its order is saved. Affects 2.0.0
  to 3.3.2.
- **Importing a file changed some dates and phone numbers.** Dates were read
  month-first or day-first depending on how each one was written, so 03-04-2020
  could become 4 March while 25-04-2020 in the same column stayed 25 April. In CSV
  files, phone numbers, postcodes and record numbers also lost a leading 0 or +.
  Values are now taken as they are written, and each column of dates is read one
  way:
  - 2020-04-03, 3 Apr 2020, and dates an Excel file stores as dates: always 3 April.
  - 03-04-2020, 03/04/2020 and 03.04.2020, also with a two-digit year or a time:
    one date in the column that can only be read one way, such as 25-04-2020,
    decides for all of them.
  - If every date could be either, they are read as the clinic's country writes
    them: month first in the US, day first elsewhere. The check step says so before
    anything is saved, with an example.
- **Imported birth dates could be in the future.** With a two-digit year, 03-04-49
  became 2049. For birth dates it is now 1949, and one written as 2049 is reported
  in the check step and left empty. Other dates, such as due dates, may still be in
  the future.
- **The AI drug check in the treatment form didn't know the patient's allergies.** It
  never got the recorded allergies, illnesses and medicines, and could answer "No
  interactions detected" for a drug the patient is allergic to. It said the same when
  the AI's answer couldn't be read. Now it gets what is recorded, warns when nothing
  is, and shows an error when there is no clear answer. An answer also disappears when
  you type another drug or choose another patient, and Enter no longer saves the
  treatment.

### Upgrading

- **Do you take online payments? Save the app's log before you update, and compare the
  payments in your Razorpay dashboard with those in Billing → Payments.** Payments
  that went missing aren't added by the update, and the log, which names their
  orders, can be lost when the container is replaced:
  `docker compose logs --no-color app > app-before-update.log`.
  The guide [Finding online payments that went missing](docs/MISSING_PAYMENTS.md) has
  every step.
- **If you have imported patients, staff, appointments, invoices or payments from a
  file, check their dates.** Records from a CSV file with dates like 03-04-2020 may
  have day and month swapped. So may those from any file with dates like 03.04.2020,
  3/4/20 or 03/04/2020 00:00, or with the month first. Dates stored by Excel as
  dates are right.
- **Check for birth dates in the future too**: patients born before 1950 whose file
  had two-digit years, as Excel often writes them in CSV files.
- The guide [Checking dates from imported files](docs/IMPORTED_DATES.md) shows how to
  find these records and correct them, and what can't be found.
- **Using AI?** The drug check now sends your AI provider the patient's age and recorded
  allergies, illnesses and medicines, without the name. It remains an aid: the dentist
  decides.

## [3.3.2] - 2027-01-02

A security release: please update as soon as you can. It closes two ways in which
anyone with a login, whatever their role, could get at passwords and keys. No
database migration.

### Security

- **Anyone signed in could get files from the server by email, its secret keys
  included.** The email API accepted attachments by file path or web address. With
  the keys, someone could sign in as an admin of any clinic on the server. An
  attachment now has to bring its own content, at most ten per message, and the
  mail connection refuses to read files or addresses. Affects 2.0.0 to 3.3.1.
- **Anyone signed in could read and change the saved mail and SMS settings**,
  passwords included. Reading and changing clinic settings now needs the admin role
  on the server, not only in the menu. Affects 2.0.0 to 3.3.1.
- The saved mail password and SMS key are no longer sent to the browser, not even
  to admins. Settings → Communications says that one is saved; leave the field
  blank to keep it. Changing the mail server or the username asks for the password
  again. The JSON export under System Settings → Backup & Export leaves both out.

### Upgrading

- No migrations and no configuration changes.
- **Has anyone you don't fully trust had a login, or can your server be reached from
  the internet? Then replace these after updating**, because updating doesn't undo a
  leak. The
  [security advisories](https://github.com/abinauv/dental-erp/security/advisories)
  have the exact steps and ways to look for misuse.
  1. `NEXTAUTH_SECRET` in `.env`. Everyone has to sign in again.
  2. Your mail password and SMS key, at the provider, then in Settings →
     Communications.
  3. The database passwords: in MySQL first, then in `.env`. Changing only `.env`
     locks the app out of its database.
  4. Payment gateway keys, at the provider. Put a new `ENCRYPTION_KEY` in `.env`
     at the same time, then enter the new keys in Settings → Billing: the saved
     ones can't be read after that change.
  5. Any other password or key in `.env`, such as those for AI, file storage and
     single sign-on.

## [3.3.1] - 2027-01-01

Fixes for the AI features: they follow each person's role, use models that still
exist, and obey Settings → AI. If you use AI, please update soon. One database
migration.

### Security

- **The AI chat and command bar ignored roles.** Any signed-in staff member could
  ask them to record a payment, create an invoice, or show invoices, staff, stock
  and treatments, whatever their role allows in the app. Both are now limited to
  what the person can do on the app's own screens. The report builder and the AI
  analysis of the audit log had the same gap and now follow the Reports page
  (admins, accountants and doctors) and the audit log (admins).

### Fixed

- **The AI settings take effect.** Settings → AI saved them, but nothing read them,
  and the page itself always showed the defaults. Turning AI, the chat
  or the command bar off hides it and refuses requests; the morning briefing has
  its own switch; economy, balanced and quality choose the size of model; payments
  and invoices above the financial limit are left to people; and AI features pause
  once the month's estimated cost reaches the budget. Two switches with nothing
  behind them, for reminders and risk scoring, are gone.
- **AI features through OpenRouter use current models.** Two of the three default
  models were on their way out: Gemini 2.5 Pro, used for most features, is no
  longer offered, and Claude Opus 4.5, used for clinical ones, stops working on
  22 January 2027. The defaults are now Claude Haiku 5.5, Sonnet 5.5 and Opus 5.5.
- Long AI answers leave room for the model's thinking, so they aren't cut off.
- The report builder, the morning briefing and other features that send the AI only
  instructions didn't work with `AI_PROVIDER` set to `anthropic` or `bedrock`, and
  long chats could fail there. Claude needs a message from the user first.
- The usage figures on Settings → AI count every AI call, with an estimated cost
  in the clinic's currency.

### Upgrading

- One migration, applied automatically by the Docker image:
  `20270103120000_ai_usage`. It adds a table.
- **Check Settings → AI.** What was saved there starts to apply. Where nothing was
  saved, the values the page shows apply: a limit of 5,000 per AI transaction and
  a budget of 10,000 a month, in your currency.
- **Using OpenRouter?** What you send to the AI, patient details included, now goes
  to Anthropic's models. Most of it went to Google's before. If you keep a list of
  who processes your patients' data, or a data agreement, check it.
- New and optional: `AI_PRICE_INPUT`, `AI_PRICE_OUTPUT` and `AI_USD_RATE`, for a
  model or currency the app has no price or exchange rate for.

## [3.3.0] - 2027-01-01

Tells admins when their installation needs a security update. Please update to
this version even if you already run 3.2.3: older ones can't show such a notice.
No database migrations.

### Added

- **Security update notices.** When the installed version has a known security
  problem, admins see it on the dashboard, with the version to update to. Twice a
  day the app reads DentalERP's published security advisories on GitHub and
  compares them with its own version. Nothing about the clinic is sent, and
  `UPDATE_CHECK="false"` turns it off.
- Admins are told on the dashboard when Razorpay is on but has no webhook secret.
  Without one, payment notifications are refused since 3.2.3.

### Fixed

- The sidebar said "v1.0" whatever version was installed. It shows the real one.

### Changed

- The [security policy](SECURITY.md) now says which versions get security fixes:
  the latest 3.x release.

### Upgrading

- No migrations and no required configuration changes.
- New and optional: `UPDATE_CHECK="false"` in `.env` stops the app from asking
  GitHub (`api.github.com`) for security advisories.
- Coming from 3.2.2 or older? Follow the steps for
  [3.2.3](#323---2027-01-01) too. They cover Razorpay, connected devices and
  invoices to patients in other states.

## [3.2.3] - 2027-01-01

A security release: please update soon, above all if your clinic takes payments
through Razorpay. It also fixes wrong tax on edited invoices. One database
migration.

### Security

- **Anyone could mark an invoice as paid, on clinics using Razorpay.** Payment
  notifications (webhooks) from Razorpay were checked against an empty key,
  because there was no way to save the webhook secret, so a forged one was
  accepted. Settings → Billing now has a **Webhook Secret** field, and
  notifications are refused until it's filled in. Genuine ones failed the same
  check, so they work for the first time. PhonePe and Paytm sign with their own
  key and weren't affected by this; they now also refuse a notification sent to
  another gateway's address.
- Survey answers, with the patient's id and IP address, could be read and
  submitted without signing in by anyone who had the survey's id.
- Anyone who had a device's id could record readings for it. Each device now has
  its own API key, based on @Vishal2Sharma's work in #143.
- Connecting a Google or Outlook calendar trusted an unsigned value in the web
  address to say whose account it was for, so a calendar could be attached to
  another user. It's now signed, expires after ten minutes, and has to match the
  signed-in user.
- Appointment reminder emails could carry another clinic's signature on
  installations with more than one clinic.

### Fixed

- **Saving a draft invoice again for a patient in another state charged 99% IGST**
  instead of 18% (#137, by @ZoliQua). Affects invoices edited since 3.1.0; see
  Upgrading for how to find them.
- The tax preview in the invoice form ignored the clinic's country and the
  patient's state (#139, by @ZoliQua). Invoices were saved with the right tax.
- Clicking a tooth submitted the treatment form, and the lower teeth were shown in
  reverse order (#138, by @ZoliQua).
- Membership plans couldn't be created or edited.
- Only purchases could be recorded as stock transactions, not usage, wastage,
  returns, sales or adjustments.
- "Create Template" and "Create Survey" on the Communications page did nothing.
- A treatment entered at cost 0 was saved at the procedure's full price.
- Invoice numbers were blank on the patient page.
- Any staff member could file, cancel or delete someone else's leave, and mark
  attendance. Now only admins can, and other staff manage their own leave.
- Appointments went by the server's time zone (UTC in Docker) instead of the
  clinic's: times that had passed were still offered today, video consultations
  were saved hours off, and the waiting time at check-in was wrong.
- Patients can be found by full name, a clinic website is accepted without
  `https://`, and bulk SMS no longer counts failures as sent.

Most of these are based on @Vishal2Sharma's work in #143.

### Changed

- Nodemailer 11, which fixes a way for a malicious mail server to stall the app,
  and other dependency updates.

### Upgrading

- One migration, applied automatically by the Docker image:
  `20270102120000_device_api_keys`.
- **If you use Razorpay:** open Settings → Billing, make up a long random Webhook
  Secret, save it, and enter the same value in Razorpay (Dashboard → Webhooks,
  with the events `payment.captured` and `order.paid`). Payments confirmed on the
  checkout page don't depend on it.
- **If you use Razorpay, check your records:** compare online payments marked as
  paid with your Razorpay dashboard. Those whose note ends in "(webhook)" were
  settled by a notification. Before this version a genuine Razorpay notification
  couldn't pass the check, unless someone had put the webhook secret into the
  database by hand.
- **If you have connected devices:** they're refused until they send a key. On the
  Devices page, use the key button to create one per device. See
  [docs/DEVICE_INTEGRATION.md](docs/DEVICE_INTEGRATION.md).
- **If you invoice patients in other states (India):** look for invoices with an
  IGST rate above 28%. Opening a draft and saving it corrects it; an invoice that
  was already issued needs a correction. To list them:

  ```sql
  SELECT i.invoiceNo, i.status, i.totalAmount, t.rate
  FROM Invoice i, JSON_TABLE(i.taxComponents, '$[*]' COLUMNS (
    code VARCHAR(20) PATH '$.code', rate VARCHAR(20) PATH '$.rate')) t
  WHERE t.code = 'IGST' AND t.rate + 0 > 28;
  ```

## [3.2.2] - 2026-12-23

Fixes sign-in being refused with "Invalid email or password" when the password
was right. No database migrations.

### Fixed

- Sign-in failed with "Invalid email or password", even for the right password,
  when the app was opened at an address other than `NEXTAUTH_URL` (#131,
  reported by @narenworkplacemail-dev). Typically `npm run dev` had moved to
  port 3001 because 3000 was taken. In development, any `localhost` port now
  works. Elsewhere the login page now says the address is the problem and how to
  fix it, and no longer blames the password for a rate limit, a deactivated
  account or a server error either. Extra addresses (e.g. a LAN IP) can be
  allowed with `BETTER_AUTH_TRUSTED_ORIGINS`. No data or passwords were affected.

### Upgrading

- No migrations and no configuration changes.
- Optional: `BETTER_AUTH_TRUSTED_ORIGINS` (comma-separated) lets people sign in
  at addresses other than `NEXTAUTH_URL`, such as the server's LAN IP.

## [3.2.1] - 2026-12-06

Fixes the setup wizard, which no newly signed-up clinic could reach, and a
set of screens that broke on real data. No database migrations.

### Fixed

- A newly signed-up clinic landed on a blank page instead of the setup wizard,
  and stayed there (#117, reported by @phuong-journal). The wizard now opens.
  Its Payment Setup step is no longer skipped, and a missing required clinic
  detail is pointed out instead of the wizard doing nothing.
- No booking screen offered free times once a clinic had set its opening hours:
  staff booking, the patient portal and online booking. Free times now follow
  each day's hours; a closed day offers none, unless the doctor has a shift.
- The treatment page didn't open, for any treatment. Its follow-up and invoice
  buttons now work.
- The patient page's medical history was always empty. Allergies, conditions
  and current medications now show.
- Today's Queue was empty unless one doctor was chosen.
- Staff → Invites led to a missing page. Staff can now be invited, and
  invitations resent or cancelled, from there.
- Receptionists saw an error on Billing. They now see the billing pages their
  role can open.
- Booking in the patient portal showed an empty form to a visitor who wasn't
  signed in, and left the portal's menu when signed in.
- A misspelt variable in a message template, such as `{{patientNmae}}`, wasn't
  caught when the template was saved, and reached patients as typed. It is now
  refused. Email templates over 500 characters can be saved: the SMS length
  limit applied to every channel.
- Smaller display fixes: blood groups as written (O+), not as stored
  (O_POSITIVE); no stray "0" on treatment plans; CRM no longer counts future
  bookings as a patient's last visit; the message volume chart shows each day;
  an empty dropdown's placeholder is greyed out, so it no longer looks like a
  chosen value.
- Sign-up no longer offers a free trial with up to 100 patients: clinics have
  had no limits since 2.0.1.

### Security

- A failed email no longer writes the recipient's address to the server log.
- `cross-spawn` 7.1.2, used by the migration tool in the image: command
  injection on Windows. ESLint's `minimatch` is 11.0.10.

### Changed

- Dependency updates, among them better-auth 1.7.28, next-intl 4.16 and the
  Anthropic SDK 1.14. The unused `@types/nodemailer` is removed: nodemailer
  ships its own types.

### Upgrading

- No migrations and no configuration changes.
- A clinic that got past the blank page by setting `onboardingCompleted` in the
  database (the workaround in #117) needs nothing more; its address, hours and
  payment details can be filled in under Settings.

## [3.2.0] - 2026-11-18

Adds a full audit trail: every change to clinic records and every sign-in is
logged, with who made it and what changed. Also fixes the dashboard's pending
count, and runs the end-to-end tests on every pull request. One database
migration; read "Upgrading" below before you upgrade.

### Added

- The audit log (Reports → Audit Log) records every change to clinic records:
  who made it and when, from where (the web app, the mobile app or the patient
  portal), which record, and each changed field's old and new value. Until now
  it held only AI actions, data imports and automations. Changes undone by a
  failed save aren't logged. Passwords, keys and tokens show only that they
  changed, and Aadhaar, PAN and bank account numbers only their last four
  digits.
- Sign-ins are logged too: staff on the web and in the mobile app, and patients
  in the portal.
- The Audit Log page lists each entry's changes (old → new) and the record's
  name, searches them, filters by more kinds of record, and is translated into
  German.

### Changed

- The end-to-end test suite runs on every pull request, not only nightly.

### Fixed

- The dashboard's "Today's appointments" card counted every booking from
  tomorrow on as pending. It now counts today's appointments not yet seen.

### Upgrading

- One migration, `20261118120000_audit_log_record_changes`. It adds two columns
  and an index to the audit log table, and takes moments.
- The audit log now grows by one row per change, about 1 KB with its indexes.
  A clinic making 300 changes a day adds about 120 MB a year. Nothing prunes
  it.

## [3.1.0] - 2026-11-17

Closes the gaps left after 3.0.0: every dead button now leads somewhere,
scheduled messages are sent, staff can reset and change their passwords, and
errors from the server come in the user's language. Also two security fixes.
One database migration; read "Upgrading" below before you upgrade.

### Added

- An inventory item page (stock levels and status, prices, supplier, recent
  stock transactions and batches) and item editing. The inventory list's
  "View details" and "Edit" used to open a missing page.
- A lab order page (details, status history and documents) with a control to
  change the order's status, and lab order editing.
- Refunds from the Payments page, in a dialog.
- Viewing and editing suppliers, including their status, in the supplier
  dialog.
- Editing draft invoices (items, discount, payment terms, notes), saving them
  as drafts or finalizing them.
- Editing treatments (clinical notes, teeth, cost, follow-up) and treatment
  plans (details and procedures; procedures already started stay in the
  plan with their progress).
- Insurance claim pages: create a claim from a patient's invoices and
  insurance policy, view it, edit it while it's a draft, and move it through
  submission, review, the insurer's decision and settlement. "New Claim",
  and a claim's "View Details" and "Edit", used to open missing pages.
- "Send later" on the Communications page: the SMS and email forms take an
  optional date and time.
- `GET /api/cron/outbox` sends scheduled messages that are due, for running
  that from an external scheduler (see `OUTBOX_INTERVAL_SECONDS` below).
- Forgot password: "Forgot password?" on the sign-in page emails a link to
  choose a new password. It works once and expires in an hour, and resetting
  signs the account out everywhere.
- Changing your password, in Settings → Profile. It signs you out on your
  other devices.
- Choosing your own password when someone else set it. Staff created by an
  admin, staff whose password an admin sets on the Staff page, and staff
  brought in by a data import must choose their own password at their next
  sign-in. Until they do, the app shows only that page, the API answers 403
  (`PASSWORD_CHANGE_REQUIRED`), and the mobile app can't sign them in.

### Changed

- The README is rewritten, with screenshots, a feature overview and an FAQ. The
  developer setup moved to `docs/DEVELOPMENT.md`; `SELF_HOSTING.md` now also
  covers health checks and running the image without Compose.
- New passwords follow the clinic's password rules from Settings → Security
  (length, upper and lower case, numbers, symbols). This applies when changing
  or resetting a password, when an admin sets one, and when accepting an
  invitation, and the rules are ticked off as you type. The rules were saved
  before but never applied. Clinic signup still needs 8 characters. Password
  expiry and the page's other settings (session timeout, login attempts,
  two-factor, IP lists) aren't applied yet.
- Email uses the server's `SMTP_*` settings for any clinic that hasn't set up
  its own in Settings → Communications, with the clinic's name as the sender.
  The sender address can be set with `SMTP_FROM`.
- Error messages from the server are in the user's language, like the rest of
  the app: the staff member's or patient's own setting, else their clinic's.
  They were always English, so a German-speaking clinic saw English errors
  under German screens. All of them are translated into German. Messages from
  the mobile app's requests follow the staff member's language too.

### Security

- Staff invitation and signup verification emails were stored in the email
  log with their links, and any signed-in staff member can read that log.
  Someone could open a pending invitation meant for a colleague (for example a
  new admin) and create that account with their own password. Emails are now
  logged with the token removed, and a migration removes the tokens already
  logged.
- Invitation and email-verification tokens were generated with
  `Math.random()`, which is predictable. They now come from the system's
  cryptographic random number generator.
- `POST /api/communications/triggers` accepted a built-in default secret when
  `CRON_SECRET` was unset. It now refuses every request until `CRON_SECRET` is
  set. (The Docker Compose setup has always required it.)

### Fixed

- Invoices showed no date: the invoice list, the invoice page ("Created on -")
  and the billing report's outstanding invoices read a field invoices don't
  have. They now show the date the invoice was created.
- The dashboard's upcoming appointments all showed 05:30 am (midnight UTC)
  instead of their booked time, listed same-day appointments in no particular
  order, and named the doctor without "Dr." as the rest of the app does.
- The demo data's doctor was named "Dr. Priya", which showed as "Dr. Dr.
  Priya Kumar". New installs seed "Priya Kumar".
- The `SMTP_*` settings in `.env` were documented (password resets "silently
  do nothing" without them) but nothing read them. They're now the email
  fallback described above. The `SMS_API_KEY` and `SMS_SENDER_ID` variables,
  also never read, are gone from the examples: SMS gateways are set per clinic.
- Scheduled emails and SMS were never sent, unless a Redis queue and its
  worker were running. The app now sends them itself within a minute of their
  time. A scheduled SMS still only goes out between 9 AM and 9 PM IST, and a
  message is cancelled instead if the patient has turned that channel off in
  the meantime.
- With more than one clinic, email and SMS could go out through another
  clinic's SMTP server or SMS gateway. Each clinic now sends with its own
  settings, and changes to them apply from the next message instead of after
  a restart.
- An SMS could not be scheduled at night even for the next day: the 9 AM–9 PM
  rule was checked against the time of scheduling. It's now checked against the
  time the SMS will go out.
- Every email or SMS sent for a particular patient failed with "Patient has
  disabled email/SMS communication". This covered the automated appointment
  reminders, birthday wishes, payment reminders, lab-ready notices and review
  requests, and bulk SMS to patients. A patient without saved communication
  preferences, which is every patient since nothing saves them, counted as
  having turned both off. Such patients now get the defaults: email and SMS on.

- Creating a lab order always failed: the form sent work types the database
  rejects.
- Searching lab orders, lab vendors, inventory items, medications and
  prescriptions failed with an error.
- The lab orders list ignored its vendor, work type and priority filters. The
  priority filter no longer offers "Rush", which no order can have.
- The supplier and new stock transaction dialogs had an opaque black backdrop
  (since 3.0.0).
- "Medical history" in the patients list opened a missing page; it now opens
  the patient's medical history.
- Changing an insurance claim's status (submitting, approving, rejecting or
  settling it) always failed with an error.
- Filtering insurance claims by date failed with an error, and the claims
  list's "Submitted" column was always empty.

### Upgrading

- New passwords must meet the rules on Settings → Security. A clinic that has
  never saved them gets the defaults shown there: at least 8 characters, with
  upper and lower case, a number and a symbol. Existing passwords keep
  working.
- Imported staff who never changed their temporary password are asked to
  choose their own at their next sign-in, and can't use the mobile app until
  they have.
- For "Forgot password?" to work, give each clinic email settings or set
  `SMTP_*` in `.env`. Without email, an admin can still set a temporary
  password on the Staff page.
- One migration, `20261113120000_redact_tokens_in_email_log`. It only rewrites
  logged email bodies, replacing invitation and verification tokens with
  `[removed]`. The emails already sent still work. Take a backup first as
  usual.
- Scheduled messages start sending after the upgrade. Any that are already
  more than 24 hours overdue are cancelled rather than sent late, with a note
  saying why; ones less than 24 hours overdue are sent.
- `OUTBOX_INTERVAL_SECONDS` (default 60) sets how often the app checks for due
  messages; `0` turns that off, for when `/api/cron/outbox` is called from
  your own scheduler instead. Running both is safe: no message is sent twice.
- A scheduled email can no longer carry attachments (they were never stored,
  so they couldn't be sent later).
- Automated patient messages (appointment reminders, birthday wishes, payment
  reminders, lab-ready notices, review requests) can now reach patients
  whenever `POST /api/communications/triggers` runs. If you call it from a
  scheduler, check your templates and trigger settings first. There is no
  screen yet to record a patient who asks not to be contacted.
- Leave `REDIS_URL` unset in the Docker Compose setup: the queue's worker isn't
  in the image, so with Redis set, email and SMS wait in the queue unsent.

## [3.0.0] - 2026-11-11

A major version because of the browser requirements below. Docker Compose
installs upgrade as usual: no database migrations and no configuration
changes.

### Changed

- **Browser support: Safari 16.4+, Chrome and Edge 111+, Firefox 128+.** The
  app's styles move to Tailwind CSS 4 (from 3.4), which relies on CSS features
  (cascade layers, `@property`, `color-mix()`) that older browsers lack; in
  them the app renders unstyled or broken. The look is unchanged in supported
  browsers.
- Tailwind CSS 4: the configuration moves from `tailwind.config.js` into
  `app/globals.css` (`@theme`), PostCSS uses `@tailwindcss/postcss` instead of
  `tailwindcss` + `autoprefixer`, and `tailwindcss-animate` is replaced by
  `tw-animate-css`.
- Prisma 7 (from 5.22). The app reaches MySQL through Prisma's MariaDB driver
  adapter (`@prisma/adapter-mariadb`) instead of Prisma's native query engine.
  The generated client lives in `lib/generated/prisma` (created by
  `npm install`; import from `@/lib/generated/prisma/client`, or `.../enums`
  for enums), and the CLI's settings are in `prisma.config.ts`.
- `npm run db:migrate` and `npm run db:push` regenerate the client themselves
  (Prisma 7's commands no longer do), and `npm run db:seed` runs
  `prisma db seed`.
- The Docker image is about 85 MB larger (664 MB). It still carries the Prisma
  CLI for `migrate deploy`, and Prisma 7's CLI loads more packages, although
  the app no longer needs Prisma's query engine.

### Added

- Visual snapshot tests for checking UI-wide changes against the UI as it
  was (`npm run visual:baseline` / `npm run visual:compare`, see
  TEST_PLAN.md): every page, plus menus, dialogs, toasts and focus states,
  on desktop, phone and in dark mode. Not run in CI.

### Fixed

- Each app instance could open up to three connection pools of
  `connection_limit` connections (one per server bundle). It now opens one,
  and opens its connections at start-up, so each instance holds exactly
  `DB_CONNECTION_LIMIT`.
- The AI suggestions' count of unconfirmed appointments for tomorrow always
  came out as zero.
- The demo users created by `npm run db:seed` couldn't sign in.
- SELF_HOSTING.md showed image versions with a leading `v` (`v1.0.0`), a tag
  that doesn't exist; the images are tagged `3.0.0`, `3.0`, `3` and `latest`.

### Upgrading

- Before upgrading, check that the browsers your clinic uses are supported
  (see above). On iPhones and iPads, Safari updates with the system, so they
  need iOS/iPadOS 16.4 or later.
- No database migrations. `DATABASE_URL` keeps its format and its
  `connection_limit`, `pool_timeout`, `connect_timeout` and `socket`
  parameters; other Prisma-specific parameters are ignored.
- The connection to MySQL is encrypted only when `DATABASE_URL` has
  `sslaccept=strict` (verify the server certificate), `sslaccept=accept_invalid_certs`
  or `sslcert=<CA file>`. If your database requires TLS, add one of them. The
  bundled Docker Compose setup doesn't need it.
- Prisma no longer reads `.env` itself. The npm scripts load it; when running
  a script directly, use `npx tsx --env-file-if-exists=.env <script>`.

## [2.1.2] - 2026-11-10

### Security

- Dependency overrides for the two open advisories: exceljs's uuid is raised
  to 11.1.1 (exceljs's latest release still pins uuid 8; the affected v3/v5/v6
  functions were never called), and the ESLint tooling's minimatch to 11
  (development only).

### Fixed

- Automated and system messages were never sent: appointment reminders,
  birthday wishes, payment reminders, lab-ready notifications, review
  requests, clinic-signup verification emails, staff invitations (and
  resends), and the settings "send test message" button. Each failed before
  sending because its log row was written without a clinic, which the
  database rejected. They now record the clinic. Messages sent by hand from
  the Communications page were not affected.
- Template emails only use templates that belong to the sender's clinic.
- Removing a device on the Devices page did nothing: the page waited for a
  confirmation dialog that it never displayed.
- The AI settings page shows whether the AI provider's credentials are
  configured, instead of always saying "Check .env".
- The AI analytics endpoints (patient segments, no-show risk, inventory and
  cash-flow forecasts) answer a signed-in user without the right role with
  403 instead of 401.

### Changed

- Removed about 200 unused imports, variables, functions and validation
  schemas flagged by code scanning. No behaviour change. `DAILY_DOMAIN` is
  dropped from the docs: the app never read it (Daily.co room URLs come from
  its API).

### Upgrading

- No migrations or configuration changes. Automated reminders, signup
  verification emails and staff invitations start sending once SMTP/SMS is
  configured; check your templates and trigger settings before upgrading if
  you don't want them to start.

## [2.1.1] - 2026-11-10

### Security

- SMS and email history (`GET /api/communications/sms` and `/email`) returned
  every clinic's messages, not just the caller's: any signed-in staff member
  could read other clinics' patient phone numbers, email addresses and message
  text. Both are now scoped to the caller's clinic. Present since the first
  release.
- The SMS log no longer stores patient-portal login codes: the code is masked
  in the log, while the patient still receives it.
- Message history filters are validated: `limit` is capped at 1000 and invalid
  dates are rejected.

### Upgrading

- No migrations or configuration changes. Upgrade promptly: every earlier
  release exposes other clinics' message history to signed-in staff.

## [2.1.0] - 2026-11-10

### Fixed

- Staff created by a data import can now sign in. Each was given a random
  temporary password that was never shown to anyone; the import result now
  lists them once, with a copy button, for the admin to hand out.
- Staff import maps role names like "Lab Tech" or "accountant" onto the
  app's roles. Unknown roles (e.g. "Nurse", which used to fail the row) import
  as receptionists.

### Security

- Rate limits on the mobile token, patient OTP, public booking and public
  payment endpoints no longer trust the client-supplied first
  `X-Forwarded-For` entry, which let a client pick a fresh rate-limit key per
  request behind a proxy that appends to that header. They now use the same
  rules as the sign-in limiter, and IPv6 clients are limited per /64.
- Patient portal OTPs are stored as an HMAC keyed with `NEXTAUTH_SECRET`
  instead of the code itself, compared in constant time, and generated from a
  cryptographic source instead of `Math.random()`. Codes requested before the
  upgrade (valid for 5 minutes) stop working; patients request a new one.
- The patient portal no longer falls back to a built-in signing secret when
  `NEXTAUTH_SECRET` is unset in production; it refuses to sign instead.

### Added

- `TRUSTED_PROXIES` (optional): the addresses or CIDR ranges of your reverse
  proxies, for setups where the proxy appends to `X-Forwarded-For` or there is
  more than one hop. Not needed behind the bundled Caddy config. See
  SELF_HOSTING.md.

### Changed

- Dependency updates: Next.js 16.4.5, Better Auth 1.7.18, @hookform/resolvers
  7, nodemailer 10.3.1, lucide-react 1.70, the AWS and Anthropic SDKs, and
  (development) jsdom 31, @testing-library/jest-dom 7, Vite 8.3.6, Vitest 5.1
  and @types/node 26. GitHub Actions moved to setup-node 7, upload-artifact 7,
  docker/metadata-action 6 and docker/login-action 4.

### Upgrading

- No database migrations and no required configuration changes. Set
  `TRUSTED_PROXIES` only if your reverse proxy appends to `X-Forwarded-For`
  (see SELF_HOSTING.md).

## [2.0.1] - 2026-11-08

### Fixed

- Clinics are no longer capped at 3 staff, 100 patients and 500 MB of
  storage. Clinic signup put every clinic on the hosted edition's FREE plan,
  whose caps a self-hosted install had no way to raise. New clinics are
  unlimited, and a migration lifts the caps on existing ones.

### Removed

- The public `/pricing` page, which listed hosted-edition plans that cannot be
  bought for a self-hosted install.

### Upgrading

- Apply the database migration `20261108120000_self_hosted_unlimited`
  (`npx prisma migrate deploy`; with Docker Compose, the `migrate` service runs
  it).

## [2.0.0] - 2026-11-08

### Added

- Internationalization across the client UI with `next-intl` and clinic-aware
  formatters; `en-IN`, `en-US`, and a full `de-DE` locale (German on core
  flows, English fallback elsewhere).
- Pluggable tax providers (`lib/tax`): India GST (CGST/SGST/IGST), EU VAT, and
  US sales tax, selected by country.
- Per-country seed data and geography (`prisma/seed-data/{IN,US,DE}`, region
  lists for address fields) and clinic-timezone-aware calendar sync.
- Staff Documents tab (uploads via the storage driver), an Add-Supplier form,
  billing-report Excel export, and an AI API-key status check.
- Outlook Calendar integration (Microsoft Graph), alongside Google Calendar.
- Background job queue (BullMQ) for email/SMS dispatch and communication
  triggers, with a zero-config inline fallback when `REDIS_URL` is unset.
- Single sign-on via OIDC, enabled by configuration (`OIDC_ISSUER`); no change
  to the credentials login when unset.
- Choice of AI provider via `AI_PROVIDER`: OpenRouter (default), Anthropic, or
  Amazon Bedrock.
- Structured JSON logging (pino) to stdout, replacing ad-hoc `console.*` in
  server code.
- Dependabot (npm + GitHub Actions) and a CodeQL analysis workflow.
- Community health files: Code of Conduct, this changelog, and `CODEOWNERS`.

### Changed

- **Node.js 24 LTS is now required to run the app** (the Docker image is built
  on `node:24-alpine`). Node 22.22.2+ still works for development.
- Authentication migrated from next-auth to Better Auth. Existing passwords are
  preserved (bcrypt); the mobile Bearer-token and patient-OTP paths are
  unchanged. Better Auth's own sign-up endpoints are disabled: accounts are
  only created by clinic signup, invitations, staff management and import.
- Dependency majors: date-fns 4, lucide-react 1, @hookform/resolvers 6, and
  (development) ESLint 10, TypeScript 7, Vite 8, Vitest 5, jsdom 30.

### Removed

- The subscription page. The self-hosted edition has no paid plans.

### Security

- Brute-force throttling on staff login and the mobile-token endpoint.
- Rate limiting on patient OTP send/verify, AI chat, public booking and the
  public payment endpoints; shared across instances via Redis when
  `REDIS_URL` is set.
- Payment gateway webhooks only settle successful payments; signed failure
  events (for example Razorpay `payment.failed`) are acknowledged and ignored.
- A gateway order can only settle the invoice it was created for, Razorpay
  payments must be captured or authorized, and gateway signatures are compared
  in constant time.
- Analytics report export (HTML) escapes all request and database text, and
  fetches its data in-process instead of from a host taken from the request.
- The video-room API only acts on the caller's own hospital's consultations.
- Staff Aadhaar/PAN numbers, salary, bank details, date of birth and home
  address are only returned to admins and to the staff member themselves.
- Deactivating a staff member, or resetting their password, ends their web
  sessions; mobile tokens stop working as soon as the user or their clinic is
  deactivated.
- Email address validation no longer backtracks quadratically on long input.
- nodemailer 10.1.4 (address-parser fixes).

### Upgrading

- Run on Node.js 24.
- Apply database migrations (`npx prisma migrate deploy`; with Docker Compose,
  the one-shot `migrate` service runs it): `20261027120000_add_invoice_tax_components`,
  `20261029120000_add_staff_document`, `20261029130000_add_better_auth` and
  `20261105120000_sync_credential_accounts`, in that order.
- No environment variable changes are required: Better Auth reuses
  `NEXTAUTH_SECRET` and `NEXTAUTH_URL`.
- Web users are signed out once by the auth migration and sign in again with
  their existing password. Mobile app sessions are unaffected.

## [1.0.0]

- Initial feature-complete release: patient management, appointments, billing
  and GST invoicing, treatments, inventory, lab, CRM, communications, the
  patient portal, tele-dentistry, AI features, self-hosting (Docker, storage
  drivers, backups), and health/readiness probes.
