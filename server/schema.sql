CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY,
  username   TEXT    NOT NULL UNIQUE,
  created_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);

CREATE TABLE IF NOT EXISTS events (
  id            INTEGER PRIMARY KEY,
  name          TEXT    NOT NULL,
  starts_at     TEXT    NOT NULL,
  total_tickets INTEGER NOT NULL CHECK (total_tickets > 0),
  created_at    INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);

-- status records how a hold ended: 'purchased' (bought) or 'released' (the buyer let go).
-- There is no 'expired' status: nothing runs at expiry time, so a timed-out hold is
-- 'active' with expires_at in the past. For that same reason there is no unique index
-- on (event_id, user_id); one hold per user is checked inside the transaction.
CREATE TABLE IF NOT EXISTS holds (
  id         INTEGER PRIMARY KEY,
  event_id   INTEGER NOT NULL REFERENCES events(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  status     TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'purchased', 'released')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);

CREATE TABLE IF NOT EXISTS tickets (
  id         INTEGER PRIMARY KEY,
  event_id   INTEGER NOT NULL REFERENCES events(id),
  hold_id    INTEGER NOT NULL REFERENCES holds(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);

-- The availability check reads these while holding the write lock. For holds, the index narrows
-- the read to active holds that haven't expired, instead of every hold the event has ever had.
CREATE INDEX IF NOT EXISTS holds_live ON holds (event_id, status, expires_at);
CREATE INDEX IF NOT EXISTS tickets_event ON tickets (event_id);
