-- 0029: refunds. A refund is a payment row with kind 'refund' and a negative amount, so every total
-- (collected, balance, Books) nets it out on its own. Every other kind stays positive.
ALTER TABLE job_payments DROP CONSTRAINT job_payments_kind_check;
ALTER TABLE job_payments DROP CONSTRAINT job_payments_amount_cents_check;
ALTER TABLE job_payments ADD CONSTRAINT job_payments_kind_check
  CHECK (kind IN ('deposit', 'progress', 'final', 'insurance', 'deductible', 'other', 'refund'));
ALTER TABLE job_payments ADD CONSTRAINT job_payments_amount_cents_check
  CHECK ((kind = 'refund' AND amount_cents < 0 AND amount_cents >= -100000000)
      OR (kind <> 'refund' AND amount_cents > 0 AND amount_cents <= 100000000));
