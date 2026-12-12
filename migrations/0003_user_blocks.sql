-- Per-user blocks: each user keeps their own block rows, so two people can block each
-- other and one lifting a block does not erase the other's. `relationships` stays the
-- source of truth for whether the room is closed; user_blocks drives the "blocked" list.
-- Additive only: existing tables and rows are not touched.

CREATE TABLE user_blocks (
  blocker_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE INDEX idx_user_blocks_blocked ON user_blocks(blocked_id);

-- Carry over the blocks that exist today. A blocked row without a blocker cannot be
-- attributed to anyone (and blocker_id is NOT NULL), so it is left out. No duplicate is
-- possible: each relationships row (one per pair) yields one (blocker, blocked) pair.
INSERT INTO user_blocks (blocker_id, blocked_id, created_at)
SELECT blocked_by, CASE WHEN user_a = blocked_by THEN user_b ELSE user_a END, updated_at
  FROM relationships
 -- blocked_by must be one of the pair: anything else would point the block at a stranger.
 WHERE status = 'blocked' AND blocked_by IN (user_a, user_b);
