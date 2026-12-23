-- 0054: send email from the company's own Gmail or Outlook.
-- The owner connects one mailbox for the whole company (both divisions). Google or Microsoft gives a send-only
-- permission; the long-lived key they hand back is stored locked (encrypted with a key that lives only in the
-- server's settings, never in the database). Disconnecting forgets the key.
-- The outbox learns to send: who it went out as, the provider's message id, tries, and files to attach.

CREATE TABLE mail_connections (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  provider         text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  email            text NOT NULL CHECK (position('@' IN email) > 1 AND length(email) <= 254),
  display_name     text NOT NULL DEFAULT '' CHECK (length(display_name) <= 120),
  token_locked     text CHECK (token_locked IS NULL OR length(token_locked) <= 8000),
  connected_by     uuid,
  connected_at     timestamptz NOT NULL DEFAULT now(),
  disconnected_at  timestamptz,
  disconnected_by  uuid,
  last_sent_at     timestamptz,
  last_error       text CHECK (last_error IS NULL OR length(last_error) <= 500),
  last_error_at    timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((disconnected_at IS NULL) = (token_locked IS NOT NULL))
);
-- One live mailbox per company.
CREATE UNIQUE INDEX mail_connections_live_idx ON mail_connections (tenant_id) WHERE disconnected_at IS NULL;

ALTER TABLE mail_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_connections FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mail_connections FOR ALL TO app_user
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON mail_connections FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
GRANT SELECT, INSERT ON mail_connections TO app_user;
GRANT UPDATE (token_locked, disconnected_at, disconnected_by, last_sent_at, last_error, last_error_at, display_name)
  ON mail_connections TO app_user;

ALTER TABLE outbox
  ADD COLUMN from_address text CHECK (from_address IS NULL OR length(from_address) <= 254),
  ADD COLUMN provider_message_id text CHECK (provider_message_id IS NULL OR length(provider_message_id) <= 300),
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100),
  ADD COLUMN last_try_at timestamptz,
  -- Files made fresh when the message goes out: [{"kind": "agreement", "id": "..."}, ...]
  ADD COLUMN attachments jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(attachments) = 'array' AND jsonb_array_length(attachments) <= 5);
GRANT UPDATE (from_address, provider_message_id, attempts, last_try_at) ON outbox TO app_user;

ALTER TABLE outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_kind_check
  CHECK (kind IN ('homeowner_install_dates', 'supplier_po', 'supplier_rep_notice', 'homeowner_invoice',
                  'carrier_completion', 'claim_correspondence', 'homeowner_work_schedule',
                  'homeowner_quote', 'homeowner_contract', 'mail_test'));
