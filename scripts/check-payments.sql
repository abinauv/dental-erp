-- Compare the recorded payments with the invoices, and list what doesn't add up.
--
-- It only reads. From the directory that holds docker-compose.yml:
--
--   docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -t "$MYSQL_DATABASE"' < check-payments.sql
--
-- Nothing listed means that everything adds up. A line is something to look at,
-- not necessarily a mistake: invoices imported with a paid amount, for example,
-- have no payments of their own.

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
SELECT h.name AS clinic, 'The paid amount differs from the payments' AS what, i.invoiceNo AS number,
       CONCAT('invoice says ', i.paidAmount, ', payments come to ', COALESCE(k.total, 0)) AS details
FROM Invoice i
JOIN Hospital h ON h.id = i.hospitalId
LEFT JOIN kept k ON k.invoiceId = i.id
WHERE i.paidAmount <> COALESCE(k.total, 0)

UNION ALL
SELECT h.name, 'Marked as paid, with an amount still open', i.invoiceNo,
       CONCAT(i.balanceAmount, ' of ', i.totalAmount, ' open')
FROM Invoice i
JOIN Hospital h ON h.id = i.hospitalId
WHERE i.status = 'PAID' AND i.balanceAmount > 0

UNION ALL
SELECT h.name, 'Refunded before, and counted as received now', p.paymentNo,
       CONCAT(p.amount, ' on ', i.invoiceNo, ', refunded ', p.refundAmount, ' on ', DATE(p.refundDate))
FROM Payment p
JOIN Invoice i ON i.id = p.invoiceId
JOIN Hospital h ON h.id = p.hospitalId
WHERE p.status = 'COMPLETED' AND p.refundAmount > 0

UNION ALL
SELECT h.name, 'A payment of 0 or less', p.paymentNo, CONCAT(p.amount, ' on ', i.invoiceNo)
FROM Payment p
JOIN Invoice i ON i.id = p.invoiceId
JOIN Hospital h ON h.id = p.hospitalId
WHERE p.status = 'COMPLETED' AND p.amount <= 0

UNION ALL
SELECT h.name, 'An installment marked as paid, with less than its amount',
       CONCAT(i.invoiceNo, ' #', s.installmentNo),
       CONCAT(COALESCE(s.paidAmount, 0), ' of ', s.amount)
FROM PaymentPlanSchedule s
JOIN PaymentPlan pp ON pp.id = s.planId
JOIN Invoice i ON i.id = pp.invoiceId
JOIN Hospital h ON h.id = pp.hospitalId
WHERE s.status = 'PAID' AND COALESCE(s.paidAmount, 0) < s.amount

UNION ALL
SELECT h.name, 'Paid online in rupees, by a clinic that bills in another currency', p.paymentNo,
       CONCAT('INR ', p.amount, ' counted as ', h.currency, ' on ', i.invoiceNo)
FROM Payment p
JOIN Invoice i ON i.id = p.invoiceId
JOIN Hospital h ON h.id = p.hospitalId
WHERE p.status = 'COMPLETED' AND p.gatewayOrderId IS NOT NULL AND h.currency <> 'INR'

UNION ALL
-- An order is saved when the checkout opens, and paid some seconds later. Both at
-- once means that the order wasn't made for this invoice here.
SELECT h.name, 'Paid online for an order that was not saved: see at the gateway what it was for',
       p.paymentNo, CONCAT(p.amount, ' on ', i.invoiceNo, ', order ', p.gatewayOrderId)
FROM Payment p
JOIN Invoice i ON i.id = p.invoiceId
JOIN Hospital h ON h.id = p.hospitalId
WHERE p.status = 'COMPLETED' AND p.gatewayOrderId IS NOT NULL
  AND ABS(TIMESTAMPDIFF(SECOND, p.createdAt, p.paymentDate)) < 2

ORDER BY clinic, what, number;

-- Checkouts that were opened and never confirmed. Most are patients who changed
-- their mind; compare with the payments at your gateway.
SELECT h.name AS clinic, p.gateway, p.gatewayOrderId AS `order`, i.invoiceNo AS invoice, p.amount,
       p.createdAt AS opened
FROM Payment p
JOIN Invoice i ON i.id = p.invoiceId
JOIN Hospital h ON h.id = p.hospitalId
WHERE p.status = 'PENDING' AND p.gatewayOrderId IS NOT NULL
  AND p.createdAt < NOW() - INTERVAL 1 DAY
ORDER BY clinic, opened;
