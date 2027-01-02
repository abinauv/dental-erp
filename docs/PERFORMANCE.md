# Performance

Where the app's time goes, what was done about it, and how to measure it again.
Written for 3.5.0 (January 2027).

## The clinic we measure with

`scripts/bench/seed-clinic.ts` fills a local database with one invented clinic:
20,000 patients, 100,000 appointments, 80,000 treatments, 60,000 invoices with
items and payments, 250,000 audit log entries, four years of history.
Test imports had added 9,000 patients when the figures below were taken.

Small clinics were never slow. What made the app slow was work that grows with
every record a clinic has ever entered, so it has to be measured with many.

## Results

Requests to the server, measured twice with 15 runs each, turn by turn. Medians; a
range where the two differ.

|                                              | Before (3.4.1) |    After | Everyone else waits, before |     after |
| -------------------------------------------- | -------------: | -------: | --------------------------: | --------: |
| Dashboard figures                            |      0.4–1.2 s |    37 ms |                      7–8 ms |    6–7 ms |
| Search bar: a patient number                 |          1.4 s |    89 ms |                      6–7 ms |      7 ms |
| Search bar: a name                           |         174 ms |    89 ms |                        6 ms |    6–7 ms |
| Appointment list                             |         225 ms |    28 ms |                        5 ms |      6 ms |
| Appointment search                           |         728 ms |    74 ms |                      6–7 ms |      6 ms |
| Invoice list                                 |         149 ms |    20 ms |                        6 ms |      6 ms |
| Invoice search                               |         509 ms |    74 ms |                        6 ms |      6 ms |
| Payment list                                 |         134 ms | 22–27 ms |                      5–6 ms |    6–7 ms |
| Treatment list                               |         820 ms |    23 ms |                        6 ms |      6 ms |
| Prescription list                            |          59 ms |    14 ms |                        5 ms |      6 ms |
| Patient record                               |          95 ms | 15–21 ms |                        6 ms |      6 ms |
| Billing overview: what is outstanding        |         142 ms |    18 ms |                       58 ms |      6 ms |
| Billing, a year by day                       |         670 ms |   126 ms |                      250 ms |    6–8 ms |
| Billing, a year of revenue                   |         245 ms |   121 ms |                      129 ms |      6 ms |
| Billing, a year by procedure                 |          1.2 s |   151 ms |                      221 ms |      6 ms |
| Billing, a year by doctor                    |          1.4 s |   156 ms |                      271 ms |    6–7 ms |
| Report on patients, a year                   |         746 ms |   276 ms |                      221 ms |     19 ms |
| Clinical report, a year                      |         649 ms |   166 ms |                      254 ms |      6 ms |
| Financial report, a year                     |          3.2 s |   141 ms |                       1.6 s |   7–10 ms |
| Operational report, a year                   |          2.4 s |   217 ms |                      465 ms |      6 ms |
| Financial report as Excel, a year            |          3.0 s |   151 ms |                       1.5 s |    7–9 ms |
| CRM dashboard                                |          1.0 s |   308 ms |                      6–7 ms |      6 ms |
| Ten people signing in at once                |         585 ms |   190 ms |                      493 ms |     85 ms |
| Importing 3,000 patients from CSV, all steps |           32 s |      2 s |                       30 ms | 85–108 ms |
| Importing 100 staff, all steps               |          6.9 s |    3.1 s |                       73 ms |     67 ms |

Ten people at work at once, on the 23 everyday requests: 10 to 11 requests a second
before, 51 to 55 after, and the median wait went from 0.8 seconds to 0.18.

Screens in a browser slowed down four times, from opening one to having its data on
it, on a later visit (7 runs):

|                 | Before |  After |
| --------------- | -----: | -----: |
| New appointment | 1.76 s | 0.98 s |
| Dashboard       | 2.02 s | 1.76 s |
| Reports         | 1.64 s | 1.18 s |
| Billing         | 1.29 s | 1.07 s |
| Appointments    | 1.15 s | 0.87 s |
| Invoices        | 1.03 s | 0.85 s |
| Treatments      | 1.06 s | 0.90 s |

Patients, a patient's record, today's queue, the new invoice and the sign-in page
differ by less than they vary from visit to visit. Most of what is left is the
browser starting the page, 0.6 to 0.8 seconds here, before it asks for any data.

The HTML of a page went from 76 KB to 10 KB, and booking an appointment from 1 MB of
data to 33 KB. The texts now come as a file of 66 KB that the browser keeps, so the
very first visit downloads as much as before. That visit measured up to 0.08 seconds
slower on two light screens, within the spread.

**Not faster**, because the time goes into sending many records: the payments report
with every payment of a year (0.9 s), the CRM segments (0.8 s). Nor is searching the
audit log (1.2 s for 250,000 entries), which looks inside the text of every entry.

**Slower**: while an import saves its rows, others wait up to 0.1 seconds instead of
0.03, for 2 seconds instead of 32. Everything else was fast already and stayed the
same. Some medians are a few milliseconds higher, such as the calendar's week (36 ms
before, 40 to 44 after) and month (121 to 127, now 128 to 134), within the spread.

Every request reads the user's role from the database, and on the web also whether
the clinic is switched on, so that a change counts at once. That is one short query,
or two on the web: about a millisecond of the 15 that a light request takes.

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
500 in one transaction. For payments it is 100, with a pause after each, because
payments at the desk and online take their numbers from the same series.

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
