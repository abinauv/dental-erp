# Checking that invoices match their payments

An invoice stores how much was paid and how much is open. In earlier versions these
amounts could differ from the payments recorded on the invoice. Version 3.4.1 stops that,
but it doesn't change what is already saved. This guide helps you find such invoices and
correct them.

No payment is lost in these cases: every one is listed on its invoice and under
**Billing → Payments**. For online payments that the app never saved, see
[Finding online payments that went missing](MISSING_PAYMENTS.md).

## What could go wrong

- **Two payments on the same invoice at the same moment**, for example an online payment
  while the receptionist records cash. One of them wasn't added to the paid amount. With
  two cash payments this happens in 3.3.3 and 3.4.0 only: before, the second one failed
  with an error.
- **A refunded online payment** could count as received again.
- **An invoice** could be created or set to paid without a payment.
- **An installment** counted as paid, whatever amount was entered. And if two people
  recorded the same one at the same moment, it was saved twice (3.3.3 and 3.4.0).

All of this is rare in daily work. Checking takes a minute.

## Find them

You need someone who can use the server's command line. In the folder with your
`docker-compose.yml`:

```bash
curl -fsSLO https://raw.githubusercontent.com/abinauv/dental-erp/main/scripts/check-payments.sql
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -t "$MYSQL_DATABASE"' < check-payments.sql
```

This only reads, and works with every version from 2.0.0 on. Nothing listed means that
everything adds up. Each line starts with the clinic and the invoice, and a letter says
what it is about:

| Line | What it means                                                                       | What to do                                                                                                                                     |
| ---- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | The invoice has a paid amount, but no payments                                      | Nothing, if it was imported from a file: the paid amount came from there. Otherwise see [step 3](#3-the-invoice)                               |
| B    | The paid amount differs from the payments                                           | Compare the payments with your cash book. Is one of them there twice? [Step 1](#1-a-payment-that-never-came-in). Then [step 3](#3-the-invoice) |
| C    | The open amount or the status doesn't fit, such as "paid" with an amount open       | [Step 3](#3-the-invoice). If the patient did pay, record the payment afterwards                                                                |
| D    | A payment was refunded, and counts as received again                                | If you gave the money back, record the refund again: Billing → Payments → Process refund. The invoice follows                                  |
| E    | A payment of 0 or less                                                              | [Step 1](#1-a-payment-that-never-came-in), then step 3                                                                                         |
| F    | An installment counts as paid, but less than its amount was paid                    | [Step 2](#2-an-installment)                                                                                                                    |
| G    | Your clinic bills in another currency, but the patient was charged this many rupees | Agree with the patient. Online payments only work in rupees                                                                                    |
| H    | A checkout that was opened and never confirmed                                      | Usually the patient changed their mind. Compare with your payment gateway                                                                      |
| I    | An online payment whose order wasn't saved when the checkout opened                 | Usually right. Compare the invoice with the one your payment gateway names                                                                     |

## Correct them

Update to 3.4.1 or later first, then make a backup:

```bash
./backup.sh
```

The commands below change your database directly, and the audit log doesn't record them.
Note what you change and why. In each one, replace `THE_ID` with the last column of the
list. Do the steps in this order, because step 3 adds up the payments.

### 1. A payment that never came in

This is for a payment of 0 or less (line E), or one that was saved twice. For line E, the
list has the payment's ID. Otherwise, list the payments of the invoice first, with the
invoice's ID from the list:

```bash
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -t "$MYSQL_DATABASE"' <<'SQL'
SELECT id, paymentNo, paymentDate, amount, paymentMethod, status, transactionId, notes
FROM Payment WHERE invoiceId = 'THE_ID' ORDER BY createdAt;
SQL
```

Then cancel the payment that never came in. It stays in the list, but no longer counts:

```bash
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot "$MYSQL_DATABASE"' <<'SQL'
UPDATE Payment SET status = 'CANCELLED' WHERE id = 'THE_ID' AND status = 'COMPLETED';
SQL
```

Don't use this for money that you received and gave back: that is a refund.

### 2. An installment

This opens the installment again for what is left of it. Then record the rest in
Billing → Payment plans once the patient pays it:

```bash
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot "$MYSQL_DATABASE"' <<'SQL'
UPDATE PaymentPlanSchedule s JOIN PaymentPlan p ON p.id = s.planId
SET s.status = 'PENDING', s.paidDate = NULL, s.paidAmount = GREATEST(0, COALESCE(s.paidAmount, 0)),
    p.status = IF(p.status = 'COMPLETED', 'ACTIVE', p.status),
    p.nextDueDate = LEAST(s.dueDate, COALESCE(p.nextDueDate, s.dueDate))
WHERE s.id = 'THE_ID' AND s.status = 'PAID';
SQL
```

### 3. The invoice

This sets the paid amount, the open amount and the status to what the invoice's payments
add up to. **Don't use it for imported invoices that have no payments** (line A): they
would become unpaid.

First make sure that the list of payments on the invoice is right, because the result is
only as good as that list. If a payment is missing there, run this first and then record
the payment in the app.

```bash
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -t "$MYSQL_DATABASE"' <<'SQL'
UPDATE Invoice i
LEFT JOIN (
  SELECT invoiceId, SUM(status = 'REFUNDED') AS refunds,
         SUM(CASE status
               WHEN 'COMPLETED' THEN amount
               WHEN 'REFUNDED' THEN amount - COALESCE(refundAmount, amount)
               ELSE 0
             END) AS total
  FROM Payment GROUP BY invoiceId
) k ON k.invoiceId = i.id
SET i.status = CASE
      WHEN i.status = 'CANCELLED' THEN 'CANCELLED'
      WHEN COALESCE(k.total, 0) > 0 AND k.total >= i.totalAmount THEN 'PAID'
      WHEN COALESCE(k.total, 0) > 0 THEN 'PARTIALLY_PAID'
      WHEN k.refunds > 0 THEN 'REFUNDED'
      WHEN i.status IN ('PAID', 'PARTIALLY_PAID') THEN 'PENDING'
      ELSE i.status
    END,
    i.paidAmount = COALESCE(k.total, 0),
    i.balanceAmount = GREATEST(0, i.totalAmount - COALESCE(k.total, 0))
WHERE i.id = 'THE_ID';
SELECT invoiceNo, status, totalAmount, paidAmount, balanceAmount FROM Invoice WHERE id = 'THE_ID';
SQL
```

The last line shows the invoice as it is now. Has the patient paid too much because of a
wrong open amount, or received a reminder for an invoice that was paid? Then tell them.

When you are done, run the check again. Only the lines you decided to leave should be
listed.
