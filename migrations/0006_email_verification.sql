-- email_verified, verification_token_hash, verification_expires_at, verification_sent_at
-- are already included in 0001_core.sql (users table definition).
-- This file is kept for ordering purposes only.

-- Index still needs to be created if not already present (safe on re-run via IF NOT EXISTS):
CREATE INDEX IF NOT EXISTS users_verification_token_idx ON users(verification_token_hash);
