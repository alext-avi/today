-- One row a day with the calories eaten and the targets in effect, saved with each
-- change. Targets keep no other history. It never holds a meal, or activity on its own.
CREATE TABLE days (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  calories INTEGER NOT NULL,
  -- The day's calorie goal with activity included. NULL until goals are set.
  goal INTEGER,
  direction TEXT,
  targets TEXT NOT NULL CHECK(json_valid(targets)),
  PRIMARY KEY(user_id,day)
) WITHOUT ROWID;
