-- 0030: approved supplements on an insurance claim. The approved claim is the scope plus supplements.
ALTER TABLE job_claims ADD COLUMN supplement_cents integer
  CHECK (supplement_cents IS NULL OR (supplement_cents >= 0 AND supplement_cents <= 100000000));
