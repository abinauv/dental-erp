-- Compare each invoice with its payments, and list what doesn't add up.
--
-- It only reads. In the folder with docker-compose.yml:
--
--   docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -t "$MYSQL_DATABASE"' < check-payments.sql
--
-- docs/CHECKING_INVOICES.md explains each line and how to correct an invoice.
-- Nothing listed means that everything adds up.

-- 1. What doesn't add up
WITH kept AS (
  -- What the payments of an invoice come to, refunds taken off
  SELECT invoiceId,
         SUM(CASE status
               WHEN 'COMPLETED' THEN amount
               WHEN 'REFUNDED' THEN amount - COALESCE(refundAmount, amount)
               ELSE 0
             END) AS total
  FROM Payment
  GROUP BY invoiceId
)
SELECT h.name AS clinic, i.invoiceNo AS invoice,
       IF(k.invoiceId IS NULL, 'A: paid amount without payments', 'B: paid amount differs from the payments') AS what,
       CONCAT('invoice: ', i.paidAmount, ' paid; payments: ', COALESCE(k.total, 0)) AS details,
       i.id AS id
FROM Invoice i
JOIN Hospital h ON h.id = i.hospitalId
LEFT JOIN kept k ON k.invoiceId = i.id
WHERE i.paidAmount <> COALESCE(k.total, 0)

UNION ALL
SELECT h.name, i.invoiceNo, 'C: open amount or status does not fit the paid amount',
       CONCAT(i.status, ', ', i.paidAmount, ' of ', i.totalAmount, ' paid, ', i.balanceAmount, ' open'), i.id
FROM Invoice i
JOIN Hospital h ON h.id = i.hospitalId
WHERE i.status <> 'CANCELLED'
  AND (i.balanceAmount <> GREATEST(0, i.totalAmount - i.paidAmount)
    OR (i.status = 'PAID' AND i.balanceAmount > 0)
    OR (i.status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE') AND i.totalAmount > 0 AND i.balanceAmount <= 0))

UNION ALL
SELECT h.name, i.invoiceNo, 'D: refunded payment counted as received again',
       CONCAT(p.paymentNo, ': ', p.amount, ', refunded ', p.refundAmount, ' on ', DATE(p.refundDate)), p.id
FROM Payment p
JOIN Invoice i ON i.id = p.invoiceId
JOIN Hospital h ON h.id = p.hospitalId
WHERE p.status = 'COMPLETED' AND p.refundAmount > 0

UNION ALL
SELECT h.name, i.invoiceNo, 'E: payment of 0 or less', CONCAT(p.paymentNo, ': ', p.amount), p.id
FROM Payment p
JOIN Invoice i ON i.id = p.invoiceId
JOIN Hospital h ON h.id = p.hospitalId
WHERE p.status = 'COMPLETED' AND p.amount <= 0

UNION ALL
SELECT h.name, i.invoiceNo, 'F: installment marked as paid, with less than its amount',
       CONCAT('no. ', s.installmentNo, ': ', COALESCE(s.paidAmount, 0), ' of ', s.amount), s.id
FROM PaymentPlanSchedule s
JOIN PaymentPlan pp ON pp.id = s.planId
JOIN Invoice i ON i.id = pp.invoiceId
JOIN Hospital h ON h.id = pp.hospitalId
WHERE s.status = 'PAID' AND COALESCE(s.paidAmount, 0) < s.amount

UNION ALL
SELECT h.name, i.invoiceNo, 'G: charged in rupees, counted in another currency',
       CONCAT(p.paymentNo, ': INR ', p.amount, ' counted as ', h.currency), p.id
FROM Payment p
JOIN Invoice i ON i.id = p.invoiceId
JOIN Hospital h ON h.id = p.hospitalId
WHERE p.status = 'COMPLETED' AND p.gatewayOrderId IS NOT NULL AND h.currency <> 'INR'

ORDER BY clinic, what, invoice;

-- 2. Online payments to compare with the list at your payment gateway
SELECT h.name AS clinic, i.invoiceNo AS invoice,
       IF(p.status = 'PENDING', 'H: checkout opened, never confirmed', 'I: recorded without a saved order') AS what,
       p.amount, p.gateway, p.gatewayOrderId AS gateway_order, p.createdAt AS recorded
FROM Payment p
JOIN Invoice i ON i.id = p.invoiceId
JOIN Hospital h ON h.id = p.hospitalId
WHERE p.gatewayOrderId IS NOT NULL
  AND ((p.status = 'PENDING' AND p.createdAt < NOW() - INTERVAL 1 DAY)
    -- An order is saved when the checkout opens, and paid some seconds later. Both
    -- at once means that it was recorded only when its confirmation came.
    OR (p.status = 'COMPLETED' AND ABS(TIMESTAMPDIFF(SECOND, p.createdAt, p.paymentDate)) < 2))
ORDER BY clinic, what, recorded;
