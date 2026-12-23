-- 0057: sign in to the CRM with your own Google or Microsoft email.
-- A person links their email account once (from their invite, or while signed in). After that they sign in with
-- it, and the same "Allow" lets the CRM send estimates and updates from their address. Sign-ins match on the
-- account's permanent id, never on the email address alone. When the company shuts that email account off,
-- a regular check sees it and ends their CRM sessions: one lockout.
-- Platform-level only: companies never read these rows directly.

CREATE TABLE user_identities (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users (id),
  provider         text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  subject          text NOT NULL CHECK (length(subject) BETWEEN 1 AND 300),
  email            text NOT NULL CHECK (position('@' IN email) > 1 AND length(email) <= 254),
  display_name     text NOT NULL DEFAULT '' CHECK (length(display_name) <= 120),
  token_locked     text CHECK (token_locked IS NULL OR length(token_locked) <= 8000),
  can_send         boolean NOT NULL DEFAULT false,
  linked_at        timestamptz NOT NULL DEFAULT now(),
  last_signed_in_at timestamptz,
  last_checked_at  timestamptz,
  last_error       text CHECK (last_error IS NULL OR length(last_error) <= 500),
  blocked_at       timestamptz,
  blocked_reason   text CHECK (blocked_reason IS NULL OR length(blocked_reason) <= 300),
  unlinked_at      timestamptz,
  unlinked_by      uuid
);
CREATE UNIQUE INDEX user_identities_subject_idx ON user_identities (provider, subject) WHERE unlinked_at IS NULL;
CREATE UNIQUE INDEX user_identities_user_idx ON user_identities (user_id, provider) WHERE unlinked_at IS NULL;
CREATE INDEX user_identities_check_idx ON user_identities (last_checked_at) WHERE unlinked_at IS NULL AND blocked_at IS NULL;

ALTER TABLE user_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_identities FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON user_identities FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
-- No grants to app_user: only platform code (sign-in, the regular check, sending) touches this table.

ALTER TABLE sessions DROP CONSTRAINT sessions_method_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_method_check
  CHECK (method IN ('password', 'phone_code', 'platform_switch', 'crew_link', 'google', 'microsoft'));

-- Who put an email in the Outbox, so it can go from their own address.
ALTER TABLE outbox ADD COLUMN created_by uuid;
