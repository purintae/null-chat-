-- Profile photos (Task 22). Additive only: one new column, nothing existing is touched.
-- The id of the user's live profile photo, an `attachments` row of purpose `avatar`; NULL for none.
ALTER TABLE users ADD COLUMN avatar_id TEXT;
