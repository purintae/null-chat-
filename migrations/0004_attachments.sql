-- Files on R2 (Task 13). Additive only: two new tables and their indexes, nothing existing is touched.
-- All timestamps are epoch milliseconds. Sizes are bytes.

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  room_id TEXT,
  uploader_id TEXT NOT NULL,
  purpose TEXT NOT NULL, -- message|preview|avatar
  -- image|video|file. A row declared `file` stays `file` whatever the bytes are (sent as an original file).
  kind TEXT NOT NULL DEFAULT 'file',
  r2_key TEXT NOT NULL,
  thumb_key TEXT, -- set only when the row was created with hasThumb
  mime TEXT NOT NULL, -- the declared mime until the blob arrives, then what the bytes say
  size INTEGER NOT NULL, -- the declared size (reserved at create), then the size R2 holds
  thumb_size INTEGER NOT NULL DEFAULT 0, -- counted once the thumb is uploaded
  name TEXT,
  width INTEGER,
  height INTEGER,
  duration_ms INTEGER,
  placeholder TEXT,
  status TEXT NOT NULL, -- uploading|ready|attached
  message_id TEXT,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX idx_attachments_room ON attachments(room_id);
CREATE INDEX idx_attachments_uploader ON attachments(uploader_id);
CREATE INDEX idx_attachments_status ON attachments(status, created_at);

-- Small key/value state of the app itself (e.g. `storage_warned`).
CREATE TABLE app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
