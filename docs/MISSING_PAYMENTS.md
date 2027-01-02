# Finding online payments that went missing

In versions 2.0.0 to 3.3.2, DentalERP could lose track of a payment that a patient made
online. The payment provider took the money, but the invoice stayed open and the payment
doesn't appear in the app. Version 3.3.3 stops this, but it can't add the payments that are
already missing. This guide helps you find and record them.

The payments that DentalERP shows are right. Some may be missing.

## Is this for you?

Yes, if both of these are true:

- you take **online payments** through Razorpay, and
- your staff also record payments, for example in cash, by card or by installment.

Online payments and payments recorded by your staff counted their numbers in two different
ways. At some point the next number was already taken. The app then couldn't save the order,
but opened the checkout anyway.

If all your payments are online, this is very unlikely. If you don't take online payments,
no money is missing.

Signs you may remember: a patient says "I have paid" and the invoice is open, or a patient
saw a technical message in English after paying.

If you use PhonePe or Paytm, compare all payments there with DentalERP as well. Payments
through these two aren't recorded automatically in any version.

## Before you update: save the log

Only the app's log names the lost orders, and updating can delete it. In the folder with your
`docker-compose.yml`:

```bash
docker compose logs --no-color app > app-before-update.log
grep -E "Failed to reserve pending payment for order|no payment record for order" app-before-update.log
```

Each line found contains an order number (`order_…`) to look up in Razorpay. Not everyone who
opened a checkout also paid.

If nothing is found, that proves nothing: the log starts again whenever the container is
replaced. Update when no patient is paying.

## Find the missing payments

1. In the Razorpay dashboard, download the report of payments for the time you have used
   online payments. Keep the **captured** ones.
2. List the online payments DentalERP knows. This only reads:

   ```bash
   docker compose exec mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -t "$MYSQL_DATABASE" -e "select p.gatewayOrderId, p.gatewayPaymentId, p.status, p.amount, i.invoiceNo, p.paymentDate from Payment p join Invoice i on i.id = p.invoiceId where p.gatewayOrderId is not null order by p.createdAt"'
   ```

   The dates in this list are in UTC, 5½ hours behind India.

3. Compare the two lists by order number (`order_…`):

   | In Razorpay | In DentalERP    | What it means                                                                                    |
   | ----------- | --------------- | ------------------------------------------------------------------------------------------------ |
   | Captured    | COMPLETED       | All is well                                                                                      |
   | Captured    | Not in the list | **Missing.** Record it by hand                                                                   |
   | Captured    | PENDING         | The confirmation never arrived. Record it by hand                                                |
   | Captured    | REFUNDED        | You refunded it. Check in Razorpay that the money was sent back: DentalERP only notes the refund |
   | No payment  | PENDING         | The patient opened the checkout and didn't pay. Nothing to do                                    |

DentalERP sends Razorpay the invoice number as the order's "receipt", so you can see which
invoice a payment was for.

Without the command line, open Billing → Payments, filter by the method "Online", and compare
dates and amounts.

## Record a missing payment

Open the invoice under Billing → Invoices and choose **Record payment**:

- **Amount:** what Razorpay captured.
- **Method:** how the patient paid according to Razorpay, such as UPI or card.
- **Date:** the day of the payment in Razorpay, not today.
- **Transaction ID:** the payment's ID, `pay_…`.
- **Note:** for example "Razorpay, recorded by hand", with the order number.

The invoice, the open amount and the billing reports are then right. Only the dashboard counts
the payment as today's revenue.

Take care in these cases:

- **The invoice is already paid.** Then the patient has paid twice, for example in cash after
  the online payment seemed to fail. The app refuses a second payment. Give one of them back.
- **The invoice was cancelled.** The app refuses the payment too. Write a new invoice, or send
  the money back.
- **The patient got payment reminders.** An apology is in order.

To check that every invoice matches the payments recorded on it, see
[Checking that invoices match their payments](CHECKING_INVOICES.md).
