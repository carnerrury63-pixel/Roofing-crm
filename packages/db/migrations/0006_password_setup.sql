-- 0006: one-time links to set or reset a password. The person picks their own password;
-- nobody else ever sees it. Only a hash of the link's token is stored.

CREATE TABLE password_setup_tokens (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users (id),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_setup_tokens_user_idx ON password_setup_tokens (user_id);

REVOKE ALL ON password_setup_tokens FROM app_user;
