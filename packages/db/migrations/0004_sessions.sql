-- 0004: sign-in sessions and failed-attempt tracking.
--
-- Both tables are owner-level only: tenant code (app_user) gets no access, because
-- sessions are checked before a tenant is chosen and must never be listed or forged
-- from inside a tenant request.

CREATE TABLE sessions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash     text NOT NULL UNIQUE,
  user_id        uuid NOT NULL REFERENCES users (id),
  tenant_id      uuid NOT NULL REFERENCES tenants (id),
  method         text NOT NULL CHECK (method IN ('password', 'phone_code', 'platform_switch')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz,
  user_agent     text
);
CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;

-- One row per sign-in identifier (an email or a phone number), for lockout and
-- for limiting how many codes are texted.
CREATE TABLE sign_in_attempts (
  identifier     text PRIMARY KEY,
  failures       integer NOT NULL DEFAULT 0,
  window_start   timestamptz NOT NULL DEFAULT now(),
  locked_until   timestamptz,
  codes_sent     integer NOT NULL DEFAULT 0,
  codes_window   timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON sessions, sign_in_attempts FROM app_user;
