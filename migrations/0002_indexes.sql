-- Lookups that 0001 left to full scans: rooms of a member, the second user of
-- a relationship pair (user_a is already the primary key's prefix), and the
-- sessions of a user.

CREATE INDEX IF NOT EXISTS idx_room_members_user ON room_members(user_id);
CREATE INDEX IF NOT EXISTS idx_relationships_user_b ON relationships(user_b);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
