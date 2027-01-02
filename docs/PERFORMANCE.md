# Performance

Where the app's time goes, what was done about it, and how to measure it again.
Written for 3.5.0 (January 2027).

## The clinic we measure with

`scripts/bench/seed-clinic.ts` fills a local database with one invented clinic:
20,000 patients, 100,000 appointments, 80,000 treatments, 60,000 invoices with
items and payments, 250,000 audit log entries, four years of history.
Test imports had added 3,000 to 12,000 patients when the figures below were taken.

Small clinics were never slow. What made the app slow was work that grows with
every record a clinic has ever entered, so it has to be measured with many.

## Results

Requests to the server, medians of 8 to 30 runs. A range is given where the median
itself differed from one measurement to the next, probably because MySQL chose another
way through the records.

|                                              | Before (3.3.2) |      After | Everyone else waits, before |  after |
| -------------------------------------------- | -------------: | ---------: | --------------------------: | -----: |
| Dashboard figures                            |      0.3–0.9 s |   32–38 ms |                        7 ms |   7 ms |
| Search bar: a patient number                 |          1.3 s |   67–83 ms |                        6 ms |   6 ms |
| Search bar: a name                           |     161–166 ms |   76–86 ms |                        6 ms |   7 ms |
| Appointment list                             |     220–239 ms |   25–29 ms |                        7 ms |   6 ms |
| Appointment search                           |         673 ms |      60 ms |                        6 ms |   6 ms |
| Invoice list                                 |     144–152 ms |      20 ms |                        6 ms |   6 ms |
| Invoice search                               |         460 ms |      58 ms |                        5 ms |   6 ms |
| Payment list                                 |     125–131 ms |  22–108 ms |                        5 ms |   6 ms |
| Treatment list                               |      0.2–0.8 s |      21 ms |                        5 ms |   6 ms |
| Prescription list                            |       57–59 ms |   13–14 ms |                        5 ms |   5 ms |
| Patient record                               |          95 ms |      16 ms |                        6 ms |   6 ms |
| Billing overview: what is outstanding        |         131 ms |   15–16 ms |                       54 ms |   6 ms |
| Billing, a year by day                       |     636–717 ms | 119–138 ms |                      247 ms |   7 ms |
| Billing, a year of revenue                   |     235–244 ms | 114–122 ms |                      130 ms |   6 ms |
| Billing, a year by procedure                 |      0.6–1.2 s |     147 ms |                      219 ms |   6 ms |
| Billing, a year by doctor                    |      0.7–1.3 s | 151–157 ms |                      253 ms |   6 ms |
| Report on patients, a year                   |         698 ms |     254 ms |                      214 ms |  17 ms |
| Clinical report, a year                      |         647 ms |     162 ms |                      250 ms |   6 ms |
| Financial report, a year                     |          2.8 s |     124 ms |                       1.2 s |   6 ms |
| Operational report, a year                   |          2.4 s |     209 ms |                      459 ms |   5 ms |
| Financial report as Excel, a year            |          2.9 s |     141 ms |                       1.4 s |   7 ms |
| Ten people signing in at once                |         588 ms |     189 ms |                      511 ms |  88 ms |
| Importing 3,000 patients from CSV, all steps |        36–71 s |      2.0 s |                      195 ms | 128 ms |
| Importing 100 staff, all steps               |          7.2 s |      3.0 s |                       79 ms |  59 ms |

Ten people at work at once, on the 23 everyday requests: 11 requests a second
before, 57 after, and the median wait went from about 800 ms to 160 ms.

Screens in a browser slowed down four times, from opening one to having its data on
it, on a later visit (7 runs):

|                 | Before |  After |
| --------------- | -----: | -----: |
| New appointment | 1.46 s | 0.92 s |
| Reports         | 1.48 s | 1.05 s |
| Billing         | 1.19 s | 0.94 s |
| Treatments      | 1.01 s | 0.84 s |
| Invoices        | 1.02 s | 0.86 s |
| Dashboard       | 1.73 s | 1.60 s |
| Appointments    | 0.98 s | 0.86 s |

Patients, a patient's record, today's queue, the new invoice and the sign-in page
differ by less than they vary from visit to visit. Most of what is left is the
browser starting the page, about 0.6 s here, before it asks for any data.

The HTML of a page went from 76 KB to 10 KB, and booking an appointment from 845 KB
of data to 33 KB. The texts now come as a file of 66 KB that the browser keeps, so
the very first visit downloads as much as before. On screens with quick data that
visit measured up to 0.08 s slower, which is within the spread.

**Not faster**, because the time goes into sending many records: the payments report
with every payment of a year (0.8 s), the CRM segments (0.7 s). Nor is searching
the audit log (1.2 s for 250,000 entries), which looks inside the text of every
entry. The payment list is quick only some of the time. An index on clinic and
payment date was tried and made no difference, so what remains is probably the
totals above the list. Everything else measured was fast already and stayed the
same.

"Everyone else waits" is how long the server answers nobody while it works on
that one request.

## What was slow, and what was done

**The database, for almost everything.** Lists, the dashboard and the reports
sort and add up by clinic and date, and there was no index for that. Search asked
questions no index can answer. The reports loaded a year of records to add them
up in JavaScript.

- Indexes for clinic and date (migration `20270105120000_indexes_for_large_clinics`).
- The dashboard reads the patient counts and the payment totals once each.
- Search finds the matching patients and numbers first, then the records by id:
  `lib/record-search.ts`.
- The reports are added up by MySQL.
- No `_count` of a relation in Prisma queries for one record or one page. On MySQL
  Prisma first counts for every record in the table.

**Imports**, which saved one row at a time: `lib/import/write-rows.ts` saves up to
500 in one transaction.

**Passwords**, which JavaScript hashed on the thread that answers everyone:
`lib/password-hash.ts`, see below.

**The pages**, which carried all of the app's texts in their HTML:
`components/i18n/messages-provider.tsx`.

## Where Rust is used, and where not

Much of the toolchain is Rust already: Turbopack and SWC build the app, Lightning
CSS and Tailwind's engine its styles. Prisma 7 moved away from its Rust engine,
because handing every row from Rust to JavaScript cost more than the engine saved.

Compiled code helps where the computer is busy calculating. Most of the time here
was spent waiting for the database, where it changes nothing.

|                                   | Today's code                                                     | Best without Rust                          | Rust                                          | Decision                                                                                               |
| --------------------------------- | ---------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Checking a password               | bcryptjs: 50 ms, ten at once 517 ms, and the server stands still | bcrypt (C++): 39 ms, 136 ms, no standstill | @node-rs/bcrypt: 39 ms, 133 ms, no standstill | **Rust.** As fast as C++, and it comes ready-made for every platform, without a script at installation |
| Reading an Excel file, 5,000 rows | ExcelJS: 256 ms                                                  | –                                          | calamine-node: 68 ms                          | **Not now.** It saves 0.2 s per file, and the only package is a few months old, by one author          |
| Reading a CSV file, 3,000 rows    | ExcelJS: 699 ms                                                  | own reader: 6 ms                           | not needed                                    | **Own reader**, 50 lines of TypeScript. It also fixed wrong dates                                      |
| Reports, dashboard, search        | seconds                                                          | better queries and indexes                 | no gain: the time is MySQL's                  | **Queries**                                                                                            |

The passwords and the Excel file were measured in the production image's base
(`node:24-alpine`).

There is no Rust code in this repository, and nobody needs a Rust toolchain.

## Measuring

Use a **local test database**. The seed adds sign-ins whose password is in the
script, and refuses a database on another machine.

```bash
# Once: fill the database (a few minutes; BENCH_SCALE=0.1 for a tenth)
DATABASE_URL=mysql://… npx tsx scripts/bench/seed-clinic.ts

# The busiest requests: median, spread, size, and how long others wait
node scripts/bench/run.mjs http://localhost:3000

# Two versions, turn by turn, so that whatever else the computer does hits both
node scripts/bench/run.mjs http://localhost:3000 http://localhost:3001

# Ten people at once
node scripts/bench/run.mjs http://localhost:3000 --clients=10

# The screens, in a browser slowed down four times
node scripts/bench/browser.mjs http://localhost:3000

# An import (adds invented patients)
node scripts/bench/import.mjs http://localhost:3000 --rows=3000
```

Measure the production build (`npm run build`), on a quiet computer, and compare
the medians. A difference smaller than the spread is no difference.

## Keeping it fast

Times vary too much between computers to test in CI. These do not:

- `tests/lib/index-hints.test.ts`: every index a query asks for exists.
- `tests/e2e/page-weight.spec.ts`: the size of the everyday pages.

When adding a list or a report: filter and sort by columns one index has in that
order (`hospitalId` first), fetch one page of it, and let MySQL do the adding up.
