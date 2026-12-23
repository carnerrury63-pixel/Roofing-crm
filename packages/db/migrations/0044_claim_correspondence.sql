-- 0044: claim emails prepared from the Insurance box (inspection reports, supplements, certificates,
-- depreciation requests...). They always wait in the Outbox for someone to approve them.
ALTER TABLE outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('homeowner_install_dates', 'supplier_po',
  'supplier_rep_notice', 'homeowner_invoice', 'carrier_completion', 'claim_correspondence'));
