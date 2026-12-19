-- Short-lived server-owned snapshots. Only the authenticated originating session may use a token.
CREATE TABLE forward_sessions (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, login TEXT NOT NULL, source TEXT NOT NULL,
  snapshot TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX forward_expiry ON forward_sessions(expires);
CREATE TABLE forward_windows (owner TEXT PRIMARY KEY, started INTEGER NOT NULL);
-- A unique reservation is also the retry receipt. Keep it through the window even after the UI closes.
CREATE TABLE forward_deliveries (
  token TEXT NOT NULL, room TEXT NOT NULL, owner TEXT NOT NULL, charged INTEGER NOT NULL,
  message TEXT NOT NULL, note TEXT NOT NULL, files TEXT NOT NULL, settled INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(token,room)
);
CREATE INDEX forward_charges ON forward_deliveries(owner,charged);
CREATE INDEX attachments_objects ON attachments(r2_key,deleted_at);
CREATE INDEX attachments_pins ON attachments(message_id,purpose,deleted_at);
