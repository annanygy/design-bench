-- Only a keyed digest is persisted. Changing either server secret invalidates access.
CREATE TABLE owner_sessions (
  digest TEXT PRIMARY KEY,
  expires INTEGER NOT NULL
);
CREATE INDEX owner_expiry ON owner_sessions(expires);
CREATE INDEX event_listing ON events(phase,created);
CREATE INDEX entry_listing ON entries(event_id,status);
