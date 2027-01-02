-- Existing Apple users remain addressable by their original subject.
ALTER TABLE users ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX users_google ON users(google_sub) WHERE google_sub IS NOT NULL;
-- Unauthenticated, short-lived challenges. No raw nonce, subject or email.
CREATE TABLE google_challenges(hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE INDEX google_expiry ON google_challenges(expires_at);
-- Short-lived, keyed hints from a completed native Apple sign-in.
ALTER TABLE users ADD COLUMN link_hint TEXT;
ALTER TABLE users ADD COLUMN link_until INTEGER;
CREATE INDEX users_link_hint ON users(link_hint) WHERE link_hint IS NOT NULL;
CREATE INDEX users_link_expiry ON users(link_until) WHERE link_until IS NOT NULL;
