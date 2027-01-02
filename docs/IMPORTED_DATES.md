# Checking dates from imported files

Up to version 3.3.2, **Settings → Data import** could save wrong dates without a
warning, and could change phone numbers from CSV files. Version 3.3.3 reads them as
written, but it doesn't change records that are already saved. This guide helps you
find and correct those.

Records typed into the app are not affected.

## Is this for you?

Yes, if you imported patients, staff, appointments, invoices or payments from a file
with dates like these:

| Dates in the file                                              | What was saved for 3 April and 25 April 2020 |
| -------------------------------------------------------------- | -------------------------------------------- |
| 03-04-2020, in a CSV file                                      | **4 March**, 25 April                        |
| 03.04.2020, 03/04/20 or 03/04/2020 00:00, in any file          | **4 March**, and the second left empty       |
| 04/03/2020 (month first), in any file                          | **4 March**, and **4 January 2022**          |
| 04-03-2020 (month first), in an Excel or PDF file              | **4 March**, and **4 January 2022**          |
| A birth year before 1950 in two digits (03-04-49), in any file | A date in **2049**, or left empty            |

These were always right: dates that Excel stores as dates, 2020-04-03, 3 Apr 2020, and
03/04/2020 with the day first.

In CSV files, phone numbers, postcodes and record numbers also lost a leading 0 or +.

## Before you start

You need someone who can use the server's command line. Make a backup, then open the
database in the folder with your `docker-compose.yml`:

```bash
./backup.sh
docker compose exec mysql sh -c 'mysql -u root -p"$MYSQL_ROOT_PASSWORD" -t "$MYSQL_DATABASE"'
```

Steps 1 to 4 only read. Step 5 changes records.

## 1. Look for birth dates in the future

Do this even if you aren't sure how your files were written.

```sql
SELECT 'patient' AS who, patientId AS number, firstName, lastName, DATE(dateOfBirth) AS saved
FROM Patient WHERE dateOfBirth > NOW() + INTERVAL 1 DAY
UNION ALL
SELECT 'staff', employeeId, firstName, lastName, DATE(dateOfBirth)
FROM Staff WHERE dateOfBirth > NOW() + INTERVAL 1 DAY;
```

The right year is 100 less. Day and month may be swapped too, so go on with step 2.

Someone born in 1926 or before may have become a child (20 became 2020). This list
doesn't show them, and version 3.3.3 still reads such years the same way.

## 2. See how each file wrote its dates

The app keeps the first 100 rows of every import, so you don't need the file.

```sql
SELECT id AS import_id, signedOffAt AS imported, fileName, fileType, field,
       SUM(v REGEXP '^[0-9]{2}-[0-9]{2}-[0-9]{4}$') AS dashes,
       SUM(v REGEXP '^[0-9]{1,2}([.][0-9]{1,2}[.][0-9]{2,4}|[-/][0-9]{1,2}[-/][0-9]{2})([ T].*)?$'
           OR v REGEXP '^[0-9]{1,2}[-/][0-9]{1,2}[-/][0-9]{4}[ T]') AS dots_or_short_or_time,
       SUM(v REGEXP '^(1[3-9]|2[0-9]|3[01])[-./]') AS day_first,
       SUM(v REGEXP '^[0-9]{1,2}[-./](1[3-9]|2[0-9]|3[01])[-./]') AS month_first,
       MIN(v) AS example, MAX(v) AS another
FROM (
  SELECT j.id, j.signedOffAt, j.fileName, j.fileType,
         JSON_UNQUOTE(JSON_EXTRACT(j.columnMapping, CONCAT('$.', JSON_QUOTE(k.col)))) AS field,
         JSON_UNQUOTE(JSON_EXTRACT(r.line, CONCAT('$.', JSON_QUOTE(k.col)))) AS v
  FROM DataImportJob j
  JOIN JSON_TABLE(JSON_KEYS(j.columnMapping), '$[*]' COLUMNS (col VARCHAR(255) PATH '$')) k
  JOIN JSON_TABLE(j.previewData, '$[*]' COLUMNS (line JSON PATH '$')) r
  WHERE j.signedOffAt IS NOT NULL
) cells
WHERE v <> '' AND field IN ('dateOfBirth', 'joiningDate', 'scheduledDate', 'dueDate', 'paymentDate')
GROUP BY id, signedOffAt, fileName, fileType, field
ORDER BY signedOffAt;
```

Go through the rules from the top for each line. The first one that fits counts.

| The line shows                                                   | The dates of that import                                                                |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `dots_or_short_or_time` and `day_first` above 0                  | **Wrong.** Day and month are swapped up to the 12th, and left empty after it            |
| `dots_or_short_or_time` and `month_first` above 0                | Right                                                                                   |
| `dots_or_short_or_time` above 0, `day_first` and `month_first` 0 | Swapped if your clinic writes the day first. The file alone can't tell                  |
| `month_first` above 0                                            | **Wrong.** Day and month are swapped up to the 12th, and moved to a later year after it |
| `fileType` is csv and `dashes` above 0                           | **Wrong.** Day and month are swapped up to the 12th, and right after it                 |
| `fileType` is csv, and the examples start with the year          | Usually right. See [What can't be found](#what-cant-be-found)                           |
| Anything else                                                    | Right                                                                                   |

## 3. List the patients to check

Do this for each import that step 2 shows as wrong. Put its `import_id` in place of
`IMPORT_ID`.

```sql
SELECT j.fileName, p.patientId, p.firstName, p.lastName, p.phone, DATE(p.dateOfBirth) AS saved,
       IF(DAY(p.dateOfBirth) > 12, '', CONCAT_WS('-', YEAR(p.dateOfBirth) - IF(p.dateOfBirth > NOW() + INTERVAL 1 DAY, 100, 0),
          LPAD(DAY(p.dateOfBirth), 2, '0'), LPAD(MONTH(p.dateOfBirth), 2, '0'))) AS if_swapped,
       IF(p.updatedAt > p.createdAt + INTERVAL 1 MINUTE, 'changed since', '') AS note
FROM Patient p
JOIN DataImportJob j ON j.hospitalId = p.hospitalId
 AND p.createdAt BETWEEN j.signedOffAt AND COALESCE(j.completedAt, j.updatedAt)
WHERE j.id = 'IMPORT_ID'
  AND (p.dateOfBirth IS NULL OR p.dateOfBirth > NOW() + INTERVAL 1 DAY
       OR (DAY(p.dateOfBirth) <= 12 AND DAY(p.dateOfBirth) <> MONTH(p.dateOfBirth)))
ORDER BY p.patientId;
```

`if_swapped` is the date with day and month exchanged. Compare a few with the original
file, an ID document or the patient. "Changed since" means that someone edited the
record after the import, so it may already be right.

For other imports, use the other table and column: `Staff` (`dateOfBirth`,
`joiningDate`), `Appointment` (`scheduledDate`), `Invoice` (`dueDate`) or `Payment`
(`paymentDate`).

The original file is the surest way to compare. The app keeps it in its uploads, at the
`filePath` shown in the table `DataImportJob`:

```bash
docker compose cp app:/app/uploads/FILE_PATH .
```

## 4. Look for phone numbers that lost a digit

This counts the phone numbers from each CSV file by length. A length that doesn't exist
in your country means that a 0 or + is missing.

```sql
SELECT j.fileName, CHAR_LENGTH(p.phone) AS digits, COUNT(*) AS patients, MIN(p.phone) AS example
FROM Patient p
JOIN DataImportJob j ON j.hospitalId = p.hospitalId AND j.entityType = 'patients' AND j.fileType = 'csv'
 AND p.createdAt BETWEEN j.signedOffAt AND COALESCE(j.completedAt, j.updatedAt)
WHERE p.phone REGEXP '^[1-9][0-9]*$'
GROUP BY j.id, j.fileName, digits
ORDER BY j.fileName, digits;
```

## 5. Correct a whole import

You can correct single patients in the app. For many, this exchanges day and month for
the patients of one import. It leaves out records that someone changed since.

**Use it only if step 2 shows that the import is wrong and has the day first**, and the
comparison in step 3 confirms it. Don't use it for files with the month first, or for a
few wrong records.

```sql
START TRANSACTION;
UPDATE Patient p
JOIN DataImportJob j ON j.id = 'IMPORT_ID' AND j.hospitalId = p.hospitalId
 AND p.createdAt BETWEEN j.signedOffAt AND COALESCE(j.completedAt, j.updatedAt)
SET p.dateOfBirth = STR_TO_DATE(CONCAT_WS('-',
      YEAR(p.dateOfBirth) - IF(p.dateOfBirth > NOW() + INTERVAL 1 DAY, 100, 0), DAY(p.dateOfBirth), MONTH(p.dateOfBirth)), '%Y-%c-%e'),
    p.updatedAt = UTC_TIMESTAMP(3) -- so that running it twice doesn't swap them back
WHERE DAY(p.dateOfBirth) <= 12
  AND (DAY(p.dateOfBirth) <> MONTH(p.dateOfBirth) OR p.dateOfBirth > NOW() + INTERVAL 1 DAY)
  AND p.updatedAt <= p.createdAt + INTERVAL 1 MINUTE;
SELECT ROW_COUNT() AS changed;
ROLLBACK;
```

As it stands, this only tries: `ROLLBACK` takes the change back. `changed` has to be the
number of patients from step 3 that have a date under `if_swapped` and no note. If it
is, run it again with `COMMIT;` in place of `ROLLBACK;`. Running it once more changes
nothing.

## What can't be found

- **CSV files with dashes, if none of the first 100 dates is after the 12th.** They look
  the same as files that were read correctly. The same goes for any file in which every
  date could be read both ways.
- **Dates that were left empty or moved to another year,** beyond the first 100 rows. The
  original file has them.
- **Lost zeros and plus signs,** other than by the length of the number.
- **Anything about the files,** if the import records are gone, for example after moving
  patients to a new database by hand. Step 1 still works.

If you can't tell, ask patients to confirm their date of birth at their next visit.
